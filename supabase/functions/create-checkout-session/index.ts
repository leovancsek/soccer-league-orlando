// Supabase Edge Function: create-checkout-session
// Deploy with: supabase functions deploy create-checkout-session
// Requires secrets set with: supabase secrets set STRIPE_SECRET_KEY=sk_...
//
// This runs server-side (Deno), so your Stripe secret key never ships in the
// app. The client calls this function after tapping "Book & Pay", gets back
// a Checkout URL, and opens it with expo-web-browser.

import { serve } from "https://deno.land/std@0.192.0/http/server.ts";
import Stripe from "https://esm.sh/stripe@14?target=deno";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";

const stripe = new Stripe(Deno.env.get("STRIPE_SECRET_KEY")!, { apiVersion: "2023-10-16" });

// Service role key — bypasses RLS. Needed because "bookings" only allows a
// user to UPDATE their own row to cancel it (see migration policies); this
// function needs to attach the Stripe session id right after creating the
// booking, which the user-scoped client is not allowed to do.
const supabaseAdmin = createClient(
  Deno.env.get("SUPABASE_URL")!,
  Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!,
);

const fail = (error: string, status: number) =>
  new Response(JSON.stringify({ error }), { status, headers: { "Content-Type": "application/json" } });

serve(async (req) => {
  try {
    const authHeader = req.headers.get("Authorization")!;
    const supabaseClient = createClient(
      Deno.env.get("SUPABASE_URL")!,
      Deno.env.get("SUPABASE_ANON_KEY")!,
      { global: { headers: { Authorization: authHeader } } }
    );

    const { data: { user } } = await supabaseClient.auth.getUser();
    if (!user) return new Response(JSON.stringify({ error: "Not authenticated" }), { status: 401 });

    // priceLabel / amountCents / gameTitle from the client are ignored: the
    // price and title always come from the games table, so a modified request
    // can't pay less than the listed price.
    const { gameId, discountCode, acceptedTerms } = await req.json();
    if (!gameId) return fail("gameId is required", 400);

    const { data: player } = await supabaseAdmin
      .from("profiles")
      .select("name, phone, avatar_url, waiver_accepted, is_suspended")
      .eq("id", user.id)
      .single();
    if (!player) return fail("Profile not found.", 403);
    if (player.is_suspended) return fail("This account is disabled. Contact support.", 403);
    if (!player.waiver_accepted) return fail("Please sign the waiver before booking.", 403);
    // Off until every user has a build with the Complete Profile screen
    // (1.2.9+) — then: supabase secrets set REQUIRE_COMPLETE_PROFILE=true
    if (Deno.env.get("REQUIRE_COMPLETE_PROFILE") === "true") {
      const digits = (player.phone || "").replace(/[^0-9]/g, "");
      if (!player.name?.trim() || digits.length < 10 || !player.avatar_url) {
        return fail("Please complete your profile (photo, name and phone) before booking.", 403);
      }
    }

    const { data: game } = await supabaseAdmin
      .from("games")
      .select("id, title, display_price, starts_at")
      .eq("id", gameId)
      .single();
    if (!game) return fail("Game not found.", 404);
    if (game.starts_at && new Date(game.starts_at).getTime() <= Date.now()) {
      return fail("This game has already started.", 400);
    }
    const priceLabel = game.display_price;
    const gameTitle = game.title;
    const amountCents = Math.round((parseFloat(String(game.display_price).replace(/[^0-9.]/g, "")) || 0) * 100);
    if (amountCents <= 0) return fail("This game has no price set.", 400);

    // Discounts are always recomputed server-side from the code itself —
    // never trust a client-supplied discounted amount.
    let finalAmountCents = amountCents;
    let discountAmountCents = 0;
    let discountCodeId = null;
    if (discountCode) {
      const { data: validation, error: validationError } = await supabaseClient
        .rpc("validate_discount_code", { p_code: discountCode, p_amount_cents: amountCents })
        .single();
      if (validationError) throw validationError;
      if (!validation.valid) {
        return new Response(JSON.stringify({ error: validation.message }), { status: 400 });
      }
      finalAmountCents = validation.final_amount_cents;
      discountAmountCents = validation.discount_amount_cents;
      discountCodeId = validation.discount_code_id;
    }

    // Record a pending booking row before redirecting to Stripe.
    const { data: booking, error: bookingError } = await supabaseClient
      .from("bookings")
      .insert({
        game_id: gameId, user_id: user.id, status: "pending_payment", amount_charged: priceLabel,
        discount_code_id: discountCodeId, discount_amount_cents: discountAmountCents,
        // Records when the player accepted the Terms of Play (refund policy).
        // Optional so builds older than 1.2.9 can still book until they update.
        terms_accepted_at: acceptedTerms ? new Date().toISOString() : null,
      })
      .select()
      .single();
    if (bookingError) throw bookingError;

    const session = await stripe.checkout.sessions.create({
      mode: "payment",
      payment_method_types: ["card"],
      line_items: [{
        price_data: {
          currency: "usd",
          product_data: { name: gameTitle || "Pickup game booking" },
          unit_amount: finalAmountCents,
        },
        quantity: 1,
      }],
      // These bring the user back into the app via its deep-link scheme
      // (registered in app.json as "soccerleagueorlando://").
      success_url: `soccerleagueorlando://payment-success?booking_id=${booking.id}`,
      cancel_url: `soccerleagueorlando://payment-cancelled?booking_id=${booking.id}`,
      metadata: { booking_id: String(booking.id), game_id: String(gameId), user_id: user.id },
    });

    const { error: sessionIdError } = await supabaseAdmin
      .from("bookings")
      .update({ stripe_checkout_session_id: session.id })
      .eq("id", booking.id);
    if (sessionIdError) throw sessionIdError;

    return new Response(JSON.stringify({ url: session.url, bookingId: booking.id }), {
      headers: { "Content-Type": "application/json" },
    });
  } catch (err) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
});

// NOTE: also set up a Stripe webhook (a second Edge Function,
// `stripe-webhook`) listening for `checkout.session.completed` to flip the
// booking's status to 'confirmed' server-side. Don't rely solely on the
// success_url redirect to confirm payment — a user can close the browser
// before it fires, so the webhook is the source of truth.
