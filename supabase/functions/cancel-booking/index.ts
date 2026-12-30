// Supabase Edge Function: cancel-booking
// Deploy with: supabase functions deploy cancel-booking
//
// A player cancels their own confirmed booking. Rules (Terms of Play):
//   - more than REFUND_WINDOW_HOURS before kickoff -> full Stripe refund, status "refunded"
//   - inside that window, before kickoff            -> cancelled, no refund, status "cancelled"
//   - after kickoff                                 -> refused (history is preserved)
// The time check runs here, server-side, against games.starts_at, so a client
// can't fake its clock to get a late refund. The booking row is never deleted.

import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const REFUND_WINDOW_HOURS = 5;

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2023-10-16" });
const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

serve(async (req) => {
  try {
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: req.headers.get("Authorization")! } } },
    );
    const { data: { user } } = await supabaseClient.auth.getUser();
    if (!user) return json({ error: "Not authenticated" }, 401);

    const { gameId, dryRun } = await req.json();
    if (!gameId) return json({ error: "gameId is required" }, 400);

    const { data: booking, error: bookingError } = await supabaseAdmin
      .from("bookings")
      .select("id, status, stripe_checkout_session_id, game:games!game_id(starts_at)")
      .eq("user_id", user.id)
      .eq("game_id", gameId)
      .eq("status", "confirmed")
      .order("created_at", { ascending: false })
      .limit(1)
      .maybeSingle();
    if (bookingError) throw bookingError;
    if (!booking) return json({ error: "No active booking found for this game." }, 404);

    const startsAt = booking.game?.starts_at ? new Date(booking.game.starts_at) : null;
    if (!startsAt) return json({ error: "This game has no start time set." }, 400);
    const hoursLeft = (startsAt.getTime() - Date.now()) / 36e5;
    if (hoursLeft <= 0) return json({ error: "This game has already started and can no longer be cancelled." }, 400);

    const refundEligible = hoursLeft >= REFUND_WINDOW_HOURS;
    // Lets the app show the right confirmation text before anything changes.
    if (dryRun) return json({ refundEligible, hoursLeft, refundWindowHours: REFUND_WINDOW_HOURS });

    let refundId: string | null = null;
    let refundAmountCents: number | null = null;
    if (refundEligible && booking.stripe_checkout_session_id) {
      const session = await stripe.checkout.sessions.retrieve(booking.stripe_checkout_session_id);
      const paymentIntent = typeof session.payment_intent === "string"
        ? session.payment_intent
        : session.payment_intent?.id;
      // A 100%-discount booking has no payment intent and nothing to refund.
      if (paymentIntent && (session.amount_total ?? 0) > 0) {
        const refund = await stripe.refunds.create(
          { payment_intent: paymentIntent, metadata: { booking_id: String(booking.id) } },
          { idempotencyKey: `cancel-booking-${booking.id}` },
        );
        refundId = refund.id;
        refundAmountCents = refund.amount;
      }
    }

    const { error: updateError } = await supabaseAdmin
      .from("bookings")
      .update({
        status: refundEligible ? "refunded" : "cancelled",
        cancelled_at: new Date().toISOString(),
        refund_id: refundId,
        refund_amount_cents: refundAmountCents,
      })
      .eq("id", booking.id)
      .eq("status", "confirmed");
    if (updateError) throw updateError;

    return json({ ok: true, refunded: refundEligible, refundAmountCents });
  } catch (err) {
    console.error("cancel-booking failed:", err);
    return json({ error: err.message }, 500);
  }
});
