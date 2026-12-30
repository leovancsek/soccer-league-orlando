import React, { createContext, useContext, useState, useCallback, useEffect } from "react";
import { Platform } from "react-native";
import Constants from "expo-constants";
import * as WebBrowser from "expo-web-browser";
import { supabase } from "../lib/supabase";
import { useAuth } from "./AuthContext";
import { initialFeatures } from "../data/seedData";

const AppContext = createContext(null);

// A game stays visible as "available" through its own calendar day (same
// day it's played), and only becomes "past" starting the next local day —
// comparing just the date, not the exact kickoff timestamp, so a game
// doesn't vanish mid-day while it's still being played/managed.
export function isPastGame(game) {
  if (!game?.startsAt) return false;
  const gameDay = new Date(game.startsAt);
  gameDay.setHours(0, 0, 0, 0);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return gameDay.getTime() < today.getTime();
}

function initials(name) {
  return name.split(" ").map((w) => w[0]).slice(0, 2).join("").toUpperCase();
}

// spotsTotal is the venue's overall field capacity (e.g. a 24-player full
// field), which can be larger than how many of those slots are actually
// open for online/casual reservation (the rest might be reserved for a
// standing league group, etc). reservableSlots is that smaller cap;
// defaults to spotsTotal for games that don't set it.
function reservableCap(game) {
  return game.reservableSlots ?? game.spotsTotal;
}

// Parses a display price like "$15" or "$45" into integer cents for Stripe.
function priceToCents(priceLabel) {
  const n = parseFloat(String(priceLabel).replace(/[^0-9.]/g, "")) || 0;
  return Math.round(n * 100);
}

// Compares "1.2.0" vs "1.10.3" numerically per segment (a plain string
// compare would wrongly rank "1.10.0" before "1.2.0").
function isNewerVersion(remote, current) {
  const r = String(remote).split(".").map(Number);
  const c = String(current).split(".").map(Number);
  for (let i = 0; i < Math.max(r.length, c.length); i++) {
    const rv = r[i] || 0;
    const cv = c[i] || 0;
    if (rv > cv) return true;
    if (rv < cv) return false;
  }
  return false;
}

function formatMessageTime(iso) {
  const d = new Date(iso);
  return d.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
}

// Maps a `games` row (joined with its organizer profile, roster entries,
// and bookings) into the shape the rest of the app expects. spotsFilled is
// always derived from real rows (roster entries + confirmed bookings)
// rather than stored, so it can never drift out of sync.
function mapGameRow(row, confirmedPlayerNames, paidPlayers) {
  const roster = row.game_rosters || [];
  const dropIns = roster.filter((r) => r.roster_type === "dropIns").map((r) => r.player_name);
  const leaguePlayers = roster.filter((r) => r.roster_type === "leaguePlayers").map((r) => r.player_name);
  const substitutes = roster.filter((r) => r.roster_type === "substitutes").map((r) => r.player_name);
  const rosterNames = [...dropIns, ...leaguePlayers, ...substitutes];
  const paidNames = confirmedPlayerNames || [];
  const allNames = [...rosterNames, ...paidNames];

  return {
    id: row.id,
    organizerId: row.organizer_id,
    format: row.format,
    listingType: row.listing_type,
    title: row.title,
    venue: row.venue,
    address: row.address,
    date: row.game_date,
    time: row.game_time,
    startsAt: row.starts_at,
    price: row.display_price,
    spotsTotal: row.spots_total,
    spotsFilled: allNames.length,
    level: row.level,
    organizer: { name: row.organizer?.name || "Unknown organizer", rating: row.organizer?.rating ?? 5.0 },
    players: allNames.map(initials),
    paidPlayers: paidPlayers || [],
    dropIns, leaguePlayers, substitutes,
    pricing: row.pricing || {},
    image: row.image_url,
    reservableSlots: row.reservable_slots,
    fieldNumber: row.field_number,
    hasReferee: row.has_referee,
    hasCamera: row.has_camera,
    hasJerseys: row.has_jerseys,
    hasVests: row.has_vests,
  };
}

const GAME_SELECT = `
  id, organizer_id, listing_type, format, title, venue, address,
  game_date, game_time, starts_at, display_price, spots_total, level, image_url,
  pricing, reservable_slots, field_number, has_referee, has_camera, has_jerseys, has_vests, created_at,
  organizer:profiles!organizer_id(name, rating),
  game_rosters(roster_type, player_name)
`;

export function AppProvider({ children }) {
  const { session, profile } = useAuth();
  const [games, setGames] = useState([]);
  const [users, setUsers] = useState([]);
  const [features, setFeatures] = useState(initialFeatures);
  const [conversations, setConversations] = useState([]);
  const [myBookings, setMyBookings] = useState([]);
  // Every non-pending booking (confirmed, cancelled, refunded), newest game
  // first: feeds the Upcoming / History tabs in Reservations.
  const [myBookingHistory, setMyBookingHistory] = useState([]);
  const [whatsappGroupUrl, setWhatsappGroupUrlState] = useState(null);
  const [blockedNames, setBlockedNames] = useState([]);
  const [adminNotifications, setAdminNotifications] = useState([]);

  const loadGames = useCallback(async () => {
    const [gamesRes, playersRes] = await Promise.all([
      supabase.from("games").select(GAME_SELECT).order("starts_at", { ascending: true }),
      supabase.rpc("get_confirmed_players"),
    ]);
    if (gamesRes.error) return;
    const namesByGameId = new Map();
    const paidPlayersByGameId = new Map();
    for (const r of playersRes.data || []) {
      if (!namesByGameId.has(r.game_id)) namesByGameId.set(r.game_id, []);
      namesByGameId.get(r.game_id).push(r.player_name);
      if (!paidPlayersByGameId.has(r.game_id)) paidPlayersByGameId.set(r.game_id, []);
      paidPlayersByGameId.get(r.game_id).push({ name: r.player_name, avatarUrl: r.avatar_url });
    }
    setGames((gamesRes.data || []).map((row) => mapGameRow(row, namesByGameId.get(row.id), paidPlayersByGameId.get(row.id))));
  }, []);

  // Re-run on login/logout: these rows are only readable when signed in,
  // and a load that ran before login would otherwise stay empty.
  useEffect(() => { loadGames(); }, [loadGames, session?.user?.id]);

  const loadMyBookings = useCallback(async () => {
    if (!session?.user) { setMyBookings([]); setMyBookingHistory([]); return; }
    const { data, error } = await supabase
      .from("bookings")
      .select("id, game_id, status, created_at, cancelled_at, refund_amount_cents")
      .eq("user_id", session.user.id)
      .neq("status", "pending_payment")
      .order("created_at", { ascending: false });
    if (error) return;
    const rows = data || [];
    setMyBookings(rows.filter((b) => b.status === "confirmed").map((b) => b.game_id));
    setMyBookingHistory(rows.map((b) => ({
      id: b.id,
      gameId: b.game_id,
      status: b.status,
      bookedAt: b.created_at,
      cancelledAt: b.cancelled_at,
      refundAmountCents: b.refund_amount_cents,
    })));
  }, [session?.user?.id]);

  useEffect(() => { loadMyBookings(); }, [loadMyBookings]);

  const loadConversations = useCallback(async () => {
    if (!session?.user) { setConversations([]); return; }
    const meId = session.user.id;
    const { data, error } = await supabase
      .from("conversations")
      .select(`
        id, game_id, player_id, organizer_id, player_last_read_at, organizer_last_read_at,
        game:games(title),
        player:profiles!player_id(name),
        organizer:profiles!organizer_id(name),
        messages(id, sender_id, body, created_at)
      `)
      .or(`player_id.eq.${meId},organizer_id.eq.${meId}`)
      .order("created_at", { foreignTable: "messages", ascending: true });
    if (error) return;
    setConversations((data || []).map((row) => {
      const iAmPlayer = row.player_id === meId;
      const otherName = iAmPlayer ? (row.organizer?.name || "Unknown") : (row.player?.name || "Unknown");
      const myLastRead = iAmPlayer ? row.player_last_read_at : row.organizer_last_read_at;
      const messages = (row.messages || []).map((m) => ({
        id: m.id,
        from: m.sender_id === meId ? "me" : "them",
        senderId: m.sender_id,
        text: m.body,
        time: formatMessageTime(m.created_at),
        createdAt: m.created_at,
      }));
      const last = messages[messages.length - 1];
      const unread = !!last && last.from === "them" && (!myLastRead || new Date(last.createdAt) > new Date(myLastRead));
      return {
        id: row.id,
        name: otherName,
        game: row.game?.title || "",
        unread,
        messages,
        _iAmPlayer: iAmPlayer,
      };
    }));
  }, [session?.user?.id]);

  useEffect(() => { loadConversations(); }, [loadConversations]);

  const loadBlocks = useCallback(async () => {
    if (!session?.user) { setBlockedNames([]); return; }
    const { data, error } = await supabase.from("user_blocks").select("target_name").eq("blocker_id", session.user.id);
    if (!error) setBlockedNames(data.map((b) => b.target_name));
  }, [session?.user?.id]);

  useEffect(() => { loadBlocks(); }, [loadBlocks]);

  // Persisted in app_settings (see migration 0012_app_settings.sql) —
  // previously only in-memory state, so it silently reset on every app
  // restart despite looking "saved" from the Admin screen.
  const loadWhatsappGroupUrl = useCallback(async () => {
    if (!session?.user) { setWhatsappGroupUrlState(null); return; }
    const { data, error } = await supabase.from("app_settings").select("value").eq("key", "whatsapp_group_url").maybeSingle();
    if (!error) setWhatsappGroupUrlState(data?.value || null);
  }, [session?.user?.id]);

  useEffect(() => { loadWhatsappGroupUrl(); }, [loadWhatsappGroupUrl, session?.user?.id]);

  // Admin-only feed of confirmed (paid) bookings — who reserved a spot and
  // for which game — written server-side by the stripe-webhook edge
  // function. RLS already restricts admin_notifications to admins, so a
  // non-admin's query here just comes back empty.
  const isAdmin = !!(profile?.is_admin || profile?.is_super_admin);

  const loadAdminNotifications = useCallback(async () => {
    if (!isAdmin) { setAdminNotifications([]); return; }
    const { data, error } = await supabase
      .from("admin_notifications")
      .select(`
        id, type, read, created_at,
        user:profiles!user_id(name),
        game:games!game_id(title, game_date, game_time)
      `)
      .order("created_at", { ascending: false })
      .limit(100);
    if (!error) setAdminNotifications(data || []);
  }, [isAdmin]);

  useEffect(() => { loadAdminNotifications(); }, [loadAdminNotifications]);

  const markNotificationRead = useCallback(async (id) => {
    setAdminNotifications((ns) => ns.map((n) => (n.id === id ? { ...n, read: true } : n)));
    await supabase.from("admin_notifications").update({ read: true }).eq("id", id);
  }, []);

  // Lets installed builds (no OTA/expo-updates channel in this app, so
  // every fix needs a fresh install) know a newer version exists in the
  // store, since Play/App Store won't always surface the update prompt.
  const [updateInfo, setUpdateInfo] = useState(null);

  const loadUpdateInfo = useCallback(async () => {
    // Force-update gating only makes sense for the native app stores — the
    // web admin portal has no store build to be stuck behind.
    if (Platform.OS === "web") return;
    const platform = Platform.OS === "ios" ? "ios" : "android";
    const { data, error } = await supabase
      .from("app_config")
      .select("latest_version, store_url, force_update")
      .eq("platform", platform)
      .maybeSingle();
    if (error || !data) return;
    const currentVersion = Constants.expoConfig?.version || "0.0.0";
    if (isNewerVersion(data.latest_version, currentVersion)) {
      setUpdateInfo({
        latestVersion: data.latest_version,
        storeUrl: data.store_url,
        forceUpdate: !!data.force_update,
      });
    } else {
      setUpdateInfo(null);
    }
  }, []);

  useEffect(() => { loadUpdateInfo(); }, [loadUpdateInfo, session?.user?.id]);

  const setWhatsappGroupUrl = useCallback(async (url) => {
    if (!session?.user) return { error: "Not signed in." };
    const { error } = await supabase.from("app_settings").upsert({
      key: "whatsapp_group_url", value: url, updated_by: session.user.id, updated_at: new Date().toISOString(),
    });
    if (error) return { error: error.message };
    setWhatsappGroupUrlState(url);
    return { ok: true };
  }, [session?.user?.id]);

  // Required by App Store Review Guideline 1.2 (user-generated content
  // apps need report + block). Kept keyed by the other person's display
  // name rather than a profile id, consistent with how blocking already works.
  const reportUser = useCallback(async (targetName, reason, details) => {
    if (!session?.user) return { error: "You must be signed in to report." };
    const { error } = await supabase.from("user_reports").insert({
      reporter_id: session.user.id, target_name: targetName, reason, details: details || null,
    });
    return error ? { error: error.message } : { ok: true };
  }, [session?.user?.id]);

  const blockUser = useCallback(async (targetName) => {
    if (!session?.user) return { error: "You must be signed in to block." };
    const { error } = await supabase.from("user_blocks").insert({
      blocker_id: session.user.id, target_name: targetName,
    });
    if (error && error.code !== "23505") return { error: error.message }; // 23505 = already blocked, treat as success
    await loadBlocks();
    return { ok: true };
  }, [session?.user?.id, loadBlocks]);

  const unblockUser = useCallback(async (targetName) => {
    if (!session?.user) return { error: "You must be signed in." };
    const { error } = await supabase.from("user_blocks").delete().eq("blocker_id", session.user.id).eq("target_name", targetName);
    if (error) return { error: error.message };
    await loadBlocks();
    return { ok: true };
  }, [session?.user?.id, loadBlocks]);

  // Called after the player chooses a reservation time slot. Reserves the
  // slot immediately (optimistic — feels instant), then redirects to Stripe
  // Checkout to collect payment. If payment fails/cancels, call
  // cancelBooking(gameId) to release the slot again (see PaymentResultScreen).
  const initiatePayment = useCallback(async (game, discountCode) => {
    const { data: { session } } = await supabase.auth.getSession();
    if (!session) return { error: "You must be signed in to book a game." };

    const { data, error } = await supabase.functions.invoke("create-checkout-session", {
      body: {
        gameId: game.id,
        gameTitle: game.title,
        priceLabel: game.price,
        amountCents: priceToCents(game.price),
        discountCode: discountCode || undefined,
        acceptedTerms: true,
      },
    });
    if (error) {
      // FunctionsHttpError's .message is a generic "non-2xx status code"
      // string — the actual reason (e.g. "This code has expired.") is in
      // the response body, reachable via error.context.
      const body = await error.context?.json?.().catch(() => null);
      return { error: body?.error || error.message };
    }
    if (data?.error) return { error: data.error };

    // Reserve the slot locally right away so the UI reflects it while the
    // user is in the Stripe browser tab. The booking row itself is created
    // server-side by create-checkout-session (pending_payment) and flipped
    // to confirmed by the Stripe webhook — this is just an optimistic mirror.
    setGames((gs) => gs.map((g) => (g.id === game.id ? { ...g, spotsFilled: Math.min(reservableCap(g), g.spotsFilled + 1) } : g)));
    setMyBookings((b) => (b.includes(game.id) ? b : [...b, game.id]));

    const result = await WebBrowser.openAuthSessionAsync(data.url, "soccerleagueorlando://payment-success");
    if (result.type !== "success") {
      // User backed out of checkout — release the slot again.
      setGames((gs) => gs.map((g) => (g.id === game.id ? { ...g, spotsFilled: Math.max(0, g.spotsFilled - 1) } : g)));
      setMyBookings((b) => b.filter((id) => id !== game.id));
      return { cancelled: true };
    }
    // Reconcile with the real, server-confirmed state.
    await loadGames();
    await loadMyBookings();
    return { ok: true, bookingId: data.bookingId };
  }, [loadGames, loadMyBookings]);

  // Cancellation goes through the cancel-booking edge function, which
  // applies the refund rule server-side (full refund if 5h+ before kickoff,
  // no refund inside 5h, refused after kickoff) and keeps the booking row
  // as history. dryRun: true only reports whether a refund would apply.
  const invokeCancel = useCallback(async (gameId, dryRun) => {
    const { data, error } = await supabase.functions.invoke("cancel-booking", { body: { gameId, dryRun } });
    if (error) {
      const body = await error.context?.json?.().catch(() => null);
      return { error: body?.error || error.message };
    }
    if (data?.error) return { error: data.error };
    return data;
  }, []);

  const getCancelPolicy = useCallback((gameId) => invokeCancel(gameId, true), [invokeCancel]);

  const cancelBooking = useCallback(async (gameId) => {
    if (!session?.user) return { error: "You must be signed in." };
    const result = await invokeCancel(gameId, false);
    await loadGames();
    await loadMyBookings();
    return result;
  }, [session?.user?.id, invokeCancel, loadGames, loadMyBookings]);

  const [usersError, setUsersError] = useState(null);

  const loadUsers = useCallback(async () => {
    if (!isAdmin) { setUsers([]); setUsersError(null); return; }
    const { data, error } = await supabase.rpc("get_admin_user_list");
    if (error) {
      // Non-admins legitimately hit the RPC's own authorization check and
      // land here too, but silently keeping the seed-data fallback for
      // everyone else made a real failure invisible — surface it in the UI
      // too, not just the console, since non-technical admins can't easily
      // check devtools.
      console.error("get_admin_user_list failed:", error.message);
      setUsersError(error.message);
      return;
    }
    setUsersError(null);
    setUsers((data || []).map((u) => ({
      id: u.id,
      name: u.name || "—",
      email: u.email,
      phone: u.phone,
      avatarUrl: u.avatar_url,
      position: u.position,
      level: u.level,
      city: u.city,
      status: u.is_suspended ? "suspended" : "active",
      role: u.is_super_admin ? "superAdmin" : u.is_admin ? "admin" : "player",
      waiverAccepted: u.waiver_accepted,
      createdAt: u.created_at,
      lastSignInAt: u.last_sign_in_at,
      lastBookingAt: u.last_booking_at,
      joined: new Date(u.created_at).toLocaleDateString(undefined, { month: "short", year: "numeric" }),
      gamesPlayed: Number(u.games_total) || 0,
      gamesLastMonth: Number(u.games_last_month) || 0,
    })));
  }, [isAdmin]);

  useEffect(() => { loadUsers(); }, [loadUsers]);

  const toggleUserStatus = useCallback(async (id) => {
    const target = users.find((u) => u.id === id);
    if (!target) return;
    const nextSuspended = target.status !== "suspended";
    setUsers((us) => us.map((u) => (u.id === id ? { ...u, status: nextSuspended ? "suspended" : "active" } : u)));
    const { error } = await supabase.rpc("set_user_suspended", { target_id: id, suspended: nextSuspended });
    if (error) await loadUsers(); // revert the optimistic flip on failure
  }, [users, loadUsers]);

  const toggleFeature = useCallback((id) => {
    setFeatures((fs) => fs.map((f) => (f.id === id ? { ...f, enabled: !f.enabled } : f)));
  }, []);

  const addRosterPlayer = useCallback(async (gameId, rosterKey, name) => {
    const game = games.find((g) => g.id === gameId);
    if (!game || game.spotsFilled >= reservableCap(game)) return { error: "This game is full." };
    const { error } = await supabase.from("game_rosters").insert({
      game_id: gameId, roster_type: rosterKey, player_name: name,
    });
    if (error) return { error: error.message };
    await loadGames();
    return { ok: true };
  }, [games, loadGames]);

  const removeRosterPlayer = useCallback(async (gameId, rosterKey, name) => {
    const { error } = await supabase
      .from("game_rosters")
      .delete()
      .eq("game_id", gameId)
      .eq("roster_type", rosterKey)
      .eq("player_name", name);
    if (error) return { error: error.message };
    await loadGames();
    return { ok: true };
  }, [loadGames]);

  const deleteGame = useCallback(async (id) => {
    const { error } = await supabase.from("games").delete().eq("id", id);
    if (error) return { error: error.message };
    setMyBookings((b) => b.filter((x) => x !== id));
    await loadGames();
    return { ok: true };
  }, [loadGames]);

  // Saves a game listing to the real `games` table — this is what makes an
  // admin-created or -edited game immediately visible to every user (it was
  // previously only mutating local, per-device mock state).
  const saveGame = useCallback(async (gameId, fields) => {
    const payload = {
      listing_type: fields.listingType,
      format: fields.format,
      title: fields.title,
      venue: fields.venue,
      address: fields.address,
      game_date: fields.date,
      game_time: fields.time,
      starts_at: fields.startsAt,
      display_price: fields.price,
      spots_total: fields.spotsTotal,
      level: fields.level,
      image_url: fields.image,
      pricing: fields.pricing,
      reservable_slots: fields.reservableSlots,
      field_number: fields.fieldNumber,
      has_referee: fields.hasReferee,
      has_camera: fields.hasCamera,
      has_jerseys: fields.hasJerseys,
      has_vests: fields.hasVests,
    };
    const { error } = gameId
      ? await supabase.from("games").update(payload).eq("id", gameId)
      : await supabase.from("games").insert({ ...payload, organizer_id: profile?.id || session?.user?.id });
    if (error) return { error: error.message };
    await loadGames();
    return { ok: true };
  }, [session?.user?.id, profile?.id, loadGames]);

  // Inserts a message and reloads just the local state for an instant echo
  // — the full conversation reload picks up anything else that changed
  // (e.g. the other participant's read receipt).
  const sendMessage = useCallback(async (conversationId, text) => {
    if (!session?.user) return { error: "You must be signed in to send messages." };
    const { data, error } = await supabase
      .from("messages")
      .insert({ conversation_id: conversationId, sender_id: session.user.id, body: text })
      .select("id, sender_id, body, created_at")
      .single();
    if (error) return { error: error.message };
    setConversations((cs) => cs.map((c) => (c.id !== conversationId ? c : {
      ...c,
      messages: [...c.messages, {
        id: data.id, from: "me", senderId: data.sender_id, text: data.body,
        time: formatMessageTime(data.created_at), createdAt: data.created_at,
      }],
    })));
    return { ok: true };
  }, [session?.user?.id]);

  // Only the sender can delete their own message (see migration 0013's
  // "Senders can delete their own messages" policy).
  const deleteMessage = useCallback(async (conversationId, messageId) => {
    if (!session?.user) return { error: "You must be signed in." };
    const { error } = await supabase.from("messages").delete().eq("id", messageId).eq("sender_id", session.user.id);
    if (error) return { error: error.message };
    setConversations((cs) => cs.map((c) => (c.id !== conversationId ? c : {
      ...c, messages: c.messages.filter((m) => m.id !== messageId),
    })));
    return { ok: true };
  }, [session?.user?.id]);

  const markRead = useCallback(async (conversationId) => {
    if (!session?.user) return;
    const convo = conversations.find((c) => c.id === conversationId);
    if (!convo || !convo.unread) return;
    setConversations((cs) => cs.map((c) => (c.id === conversationId ? { ...c, unread: false } : c)));
    const column = convo._iAmPlayer ? "player_last_read_at" : "organizer_last_read_at";
    await supabase.from("conversations").update({ [column]: new Date().toISOString() }).eq("id", conversationId);
  }, [session?.user?.id, conversations]);

  // Finds the existing conversation for this game/player/organizer pair, or
  // creates one. Returns the conversation id (or null if the organizer is
  // viewing their own game listing).
  const openOrCreateConversation = useCallback(async (game) => {
    if (!session?.user || !game.organizerId) return null;
    const meId = session.user.id;
    if (meId === game.organizerId) return null;

    const { data: existing } = await supabase
      .from("conversations")
      .select("id")
      .eq("game_id", game.id)
      .eq("player_id", meId)
      .eq("organizer_id", game.organizerId)
      .maybeSingle();

    let convoId = existing?.id;
    if (!convoId) {
      const { data: inserted, error } = await supabase
        .from("conversations")
        .insert({ game_id: game.id, player_id: meId, organizer_id: game.organizerId })
        .select("id")
        .single();
      if (error) return null;
      convoId = inserted.id;
    }
    await loadConversations();
    return { id: convoId };
  }, [session?.user?.id, loadConversations]);

  // Admin-only metrics: how many games each player has participated in
  // recently/overall. Backed by a security-definer RPC since bookings/
  // game_rosters RLS otherwise only exposes a user's own rows.
  const getUserBookings = useCallback(async (userId) => {
    const { data, error } = await supabase.rpc("admin_get_user_bookings", { target_user_id: userId });
    if (error) return { error: error.message };
    return { ok: true, bookings: data || [] };
  }, []);

  const getPlayerParticipationStats = useCallback(async () => {
    const { data, error } = await supabase.rpc("get_player_participation_stats");
    if (error) return { error: error.message };
    return { ok: true, stats: data || [] };
  }, []);

  const value = {
    games, users, features, conversations, myBookings, myBookingHistory, whatsappGroupUrl, updateInfo,
    upcomingGames: games.filter((g) => !isPastGame(g)),
    pastGames: games.filter((g) => isPastGame(g)),
    initiatePayment, cancelBooking, getCancelPolicy, getUserBookings, toggleUserStatus, toggleFeature,
    addRosterPlayer, removeRosterPlayer, deleteGame, saveGame, setWhatsappGroupUrl,
    sendMessage, deleteMessage, markRead, openOrCreateConversation,
    blockedNames, reportUser, blockUser, unblockUser,
    getPlayerParticipationStats,
    refreshGames: loadGames,
    refreshUsers: loadUsers, usersError,
    adminNotifications, markNotificationRead, refreshAdminNotifications: loadAdminNotifications,
  };

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}

export function useApp() {
  const ctx = useContext(AppContext);
  if (!ctx) throw new Error("useApp must be used within AppProvider");
  return ctx;
}
