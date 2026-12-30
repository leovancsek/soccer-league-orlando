import React, { createContext, useContext, useEffect, useState } from "react";
import * as Linking from "expo-linking";
import { supabase } from "../lib/supabase";

const AuthContext = createContext(null);

// Pulls token/type params out of a Supabase auth redirect URL. These can
// land either as a URL fragment (soccerleagueorlando://reset-password#
// access_token=...&refresh_token=...&type=recovery) or as query params
// (?code=...&type=recovery) depending on the Supabase project's email
// link settings — handles either shape.
function parseAuthDeepLink(url) {
  if (!url) return {};
  const params = {};
  const hashIndex = url.indexOf("#");
  const queryIndex = url.indexOf("?");
  // Query params (?code=...) end at the hash, if there is one.
  if (queryIndex !== -1) {
    const end = hashIndex !== -1 && hashIndex > queryIndex ? hashIndex : url.length;
    for (const [key, value] of new URLSearchParams(url.slice(queryIndex + 1, end))) params[key] = value;
  }
  // Fragment params (#access_token=...&refresh_token=...&type=recovery) go to the end.
  if (hashIndex !== -1) {
    for (const [key, value] of new URLSearchParams(url.slice(hashIndex + 1))) params[key] = value;
  }
  return params;
}

export function AuthProvider({ children }) {
  const [session, setSession] = useState(undefined); // undefined = still loading
  const [profile, setProfile] = useState(null);
  // True while the user is in the middle of the password-recovery deep
  // link flow — lets RootNavigator force the ResetPassword screen even
  // though establishing the recovery session makes `session` non-null.
  const [passwordRecovery, setPasswordRecovery] = useState(false);

  // Handles the "soccerleagueorlando://reset-password" link Supabase emails
  // out (see requestPasswordReset below). detectSessionInUrl is off (see
  // lib/supabase.js) because React Native has no window.location for
  // supabase-js to auto-parse, so this does it by hand: pull the
  // recovery tokens (or PKCE code) out of the URL and establish a session
  // from them, so ResetPasswordScreen has something to call updateUser against.
  const handleAuthDeepLink = async (url) => {
    const params = parseAuthDeepLink(url);
    if (params.type !== "recovery") return;
    if (params.access_token && params.refresh_token) {
      const { error } = await supabase.auth.setSession({
        access_token: params.access_token,
        refresh_token: params.refresh_token,
      });
      if (!error) setPasswordRecovery(true);
    } else if (params.code) {
      const { error } = await supabase.auth.exchangeCodeForSession(params.code);
      if (!error) setPasswordRecovery(true);
    }
  };

  useEffect(() => {
    supabase.auth.getSession()
      .then(({ data }) => setSession(data.session))
      .catch((err) => {
        // Without this, an unexpected rejection here leaves `session`
        // stuck at `undefined` forever — RootNavigator's isLoading never
        // clears, so the app just spins indefinitely with no indication
        // why. Fall back to "no session" rather than hang.
        console.error("getSession failed, treating as signed out:", err);
        setSession(null);
      });
    const { data: sub } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));

    Linking.getInitialURL().then((url) => { if (url) handleAuthDeepLink(url); });
    const linkSub = Linking.addEventListener("url", ({ url }) => handleAuthDeepLink(url));

    return () => { sub.subscription.unsubscribe(); linkSub.remove(); };
  }, []);

  const fetchProfile = async (userId) => {
    const { data, error } = await supabase.from("profiles").select("*").eq("id", userId).single();
    if (!error) setProfile(data);
    return { data, error };
  };

  useEffect(() => {
    if (!session?.user) { setProfile(null); return; }
    fetchProfile(session.user.id).then(({ data }) => {
      // Admin "Desativar" (see set_user_suspended RPC) — enforced here since
      // Supabase auth has no per-row RLS hook into sign-in itself. Covers
      // both a fresh login and an admin suspending someone mid-session.
      if (data?.is_suspended) supabase.auth.signOut();
    });
  }, [session?.user?.id]);

  // Re-checks the profile row — used after the user returns from signing
  // the Smartwaiver waiver, since only the smartwaiver-webhook Edge
  // Function (server-side) ever flips waiver_accepted to true.
  const refreshProfile = async () => {
    if (!session?.user) return { error: "Not signed in." };
    const { data, error } = await fetchProfile(session.user.id);
    return error ? { error: error.message } : { data };
  };

  // ---- Registration requirements: email, password (min 8 chars), full name ----
  const register = async ({ email, password, name }) => {
    if (!email || !password || !name) {
      return { error: "Name, email, and password are required." };
    }
    if (password.length < 8) {
      return { error: "Password must be at least 8 characters." };
    }
    const { data, error } = await supabase.auth.signUp({
      email,
      password,
      options: { data: { name } }, // consumed by the handle_new_user() trigger
    });
    if (error) return { error: error.message };
    // If email confirmations are enabled in your Supabase project (recommended),
    // data.session will be null here until the user verifies their email.
    return { data };
  };

  const login = async ({ email, password }) => {
    const { data, error } = await supabase.auth.signInWithPassword({ email, password });
    if (error) return { error: error.message };
    const { data: profileRow } = await fetchProfile(data.user.id);
    if (profileRow?.is_suspended) {
      await supabase.auth.signOut();
      return { error: "This account has been suspended." };
    }
    return { data };
  };

  const logout = async () => {
    await supabase.auth.signOut();
  };

  // Permanently deletes the signed-in user's account and all owned data
  // (see migration 0008_delete_own_account.sql) via delete_own_account(),
  // then signs out locally since the session is no longer valid anyway.
  const deleteAccount = async () => {
    if (!session?.user) return { error: "Not signed in." };
    const { error } = await supabase.rpc("delete_own_account");
    if (error) return { error: error.message };
    await supabase.auth.signOut();
    return { ok: true };
  };

  // Persists edits (name, position, level, city, bio) to the signed-in
  // user's row and refreshes local state so ProfileScreen reflects them.
  const updateProfile = async (fields) => {
    if (!session?.user) return { error: "Not signed in." };
    const { data, error } = await supabase
      .from("profiles")
      .update(fields)
      .eq("id", session.user.id)
      .select()
      .single();
    if (error) return { error: error.message };
    setProfile(data);
    return { data };
  };

  // ---- Password auto-reset: sends a reset-link email via Supabase Auth ----
  const requestPasswordReset = async (email) => {
    const redirectTo = Linking.createURL("reset-password");
    const { error } = await supabase.auth.resetPasswordForEmail(email, { redirectTo });
    if (error) return { error: error.message };
    return { ok: true };
  };

  // Called from ResetPasswordScreen once the user lands back in-app from the
  // email link. Signs out afterward (rather than leaving the recovery
  // session active) so the user logs back in fresh with their new password.
  const completePasswordReset = async (newPassword) => {
    if (newPassword.length < 8) return { error: "Password must be at least 8 characters." };
    const { error } = await supabase.auth.updateUser({ password: newPassword });
    if (error) return { error: error.message };
    setPasswordRecovery(false);
    await supabase.auth.signOut();
    return { ok: true };
  };

  const value = {
    session,
    profile,
    isLoading: session === undefined,
    isAuthenticated: !!session,
    passwordRecovery,
    register,
    login,
    logout,
    deleteAccount,
    updateProfile,
    refreshProfile,
    requestPasswordReset,
    completePasswordReset,
  };

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth() {
  const ctx = useContext(AuthContext);
  if (!ctx) throw new Error("useAuth must be used within AuthProvider");
  return ctx;
}
