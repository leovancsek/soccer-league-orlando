import React, { useState, useEffect, useCallback } from "react";
import { View, Text, Image, ScrollView, TouchableOpacity, TextInput, StyleSheet, Switch, Alert, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { supabase } from "../lib/supabase";
import { colors, spacing, radius } from "../theme/theme";
import { Avatar, Button, HeaderLogo, NotificationBell, OccupancyBar } from "../components/Shared";
import { useFilteredUsers, UserFilters, UserRow, UserDetailModal } from "../components/AdminUsers";
import { ROSTER_CONFIG } from "../data/seedData";
import { useLocale } from "../i18n/LocaleContext";

export default function AdminScreen({ navigation, route }) {
  const { t } = useLocale();
  const {
    games, upcomingGames, pastGames, users, usersError, refreshUsers, features, toggleFeature, addRosterPlayer, removeRosterPlayer, deleteGame,
    whatsappGroupUrl, setWhatsappGroupUrl,
    adminNotifications, markNotificationRead,
  } = useApp();
  const { profile } = useAuth();
  const isSuperAdmin = !!profile?.is_super_admin;
  const [section, setSection] = useState(route?.params?.section || "games");

  // A bell tap from another tab passes a section via navigation params —
  // apply it even if this screen instance was already mounted.
  useEffect(() => {
    if (route?.params?.section) setSection(route.params.section);
  }, [route?.params?.section]);
  const [waInput, setWaInput] = useState(whatsappGroupUrl || "");
  const [savingWa, setSavingWa] = useState(false);

  useEffect(() => { setWaInput(whatsappGroupUrl || ""); }, [whatsappGroupUrl]);
  const [selectedUser, setSelectedUser] = useState(null);
  const usersFilter = useFilteredUsers(users, "newest");
  const activityFilter = useFilteredUsers(users, "lastBooking");
  const [accounts, setAccounts] = useState([]);
  const [loadingAccounts, setLoadingAccounts] = useState(false);
  const [overridingId, setOverridingId] = useState(null);
  const [discounts, setDiscounts] = useState([]);
  const [loadingDiscounts, setLoadingDiscounts] = useState(false);
  const [discountBusyId, setDiscountBusyId] = useState(null);
  const [newCode, setNewCode] = useState("");
  const [newType, setNewType] = useState("percent");
  const [newValue, setNewValue] = useState("");
  const [newExpiresAt, setNewExpiresAt] = useState("");
  const [newMaxUses, setNewMaxUses] = useState("");
  const [creatingDiscount, setCreatingDiscount] = useState(false);
  const activeUsers = users.filter((u) => u.status === "active").length;
  const enabledFeatures = features.filter((f) => f.enabled).length;

  const loadAccounts = useCallback(async () => {
    setLoadingAccounts(true);
    const { data, error } = await supabase
      .from("profiles")
      .select("id, name, waiver_accepted, waiver_accepted_at, is_admin, is_super_admin, created_at")
      .order("created_at", { ascending: false });
    setLoadingAccounts(false);
    if (!error) setAccounts(data);
  }, []);

  useEffect(() => {
    if (section === "waivers") loadAccounts();
  }, [section, loadAccounts]);

  // Users and Player Activity share one real list; refetch whenever either
  // tab is opened so new sign-ups / bookings show up without a reload.
  useEffect(() => {
    if (section === "users" || section === "playerActivity") refreshUsers();
  }, [section, refreshUsers]);

  const loadDiscounts = useCallback(async () => {
    setLoadingDiscounts(true);
    const { data, error } = await supabase
      .from("discount_codes")
      .select("*")
      .order("created_at", { ascending: false });
    setLoadingDiscounts(false);
    if (!error) setDiscounts(data);
  }, []);

  useEffect(() => {
    if (section === "discounts") loadDiscounts();
  }, [section, loadDiscounts]);

  const createDiscount = async () => {
    const code = newCode.trim().toUpperCase();
    const value = parseInt(newValue, 10);
    if (!code || !value || value <= 0) {
      Alert.alert(t("admin.discountInvalidTitle"), t("admin.discountInvalidBody"));
      return;
    }
    if (newType === "percent" && value > 100) {
      Alert.alert(t("admin.discountInvalidTitle"), t("admin.discountPercentTooHigh"));
      return;
    }
    const maxUses = newMaxUses.trim() ? parseInt(newMaxUses, 10) : null;
    const expiresAt = newExpiresAt.trim() ? new Date(newExpiresAt.trim()) : null;
    if (newExpiresAt.trim() && isNaN(expiresAt?.getTime())) {
      Alert.alert(t("admin.discountInvalidTitle"), t("admin.discountInvalidDate"));
      return;
    }
    setCreatingDiscount(true);
    const { error } = await supabase.from("discount_codes").insert({
      code,
      discount_type: newType,
      discount_value: value,
      max_uses: maxUses,
      expires_at: expiresAt ? expiresAt.toISOString() : null,
      created_by: profile?.id,
    });
    setCreatingDiscount(false);
    if (error) {
      Alert.alert(t("admin.couldntCreateDiscount"), error.message);
      return;
    }
    setNewCode(""); setNewValue(""); setNewExpiresAt(""); setNewMaxUses("");
    loadDiscounts();
  };

  const toggleDiscountActive = async (d) => {
    setDiscountBusyId(d.id);
    const { error } = await supabase.from("discount_codes").update({ active: !d.active }).eq("id", d.id);
    setDiscountBusyId(null);
    if (error) Alert.alert(t("admin.couldntUpdate"), error.message);
    else loadDiscounts();
  };

  const deleteDiscount = (d) => {
    Alert.alert(t("admin.deleteDiscountTitle"), t("admin.deleteDiscountBody", d.code), [
      { text: t("common.cancel"), style: "cancel" },
      {
        text: t("common.delete"),
        style: "destructive",
        onPress: async () => {
          setDiscountBusyId(d.id);
          const { error } = await supabase.from("discount_codes").delete().eq("id", d.id);
          setDiscountBusyId(null);
          if (error) Alert.alert(t("admin.couldntUpdate"), error.message);
          else loadDiscounts();
        },
      },
    ]);
  };

  const overrideWaiver = (account) => {
    Alert.alert(
      t("admin.overrideWaiverTitle"),
      t("admin.overrideWaiverBody", account.name),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.confirm"),
          onPress: async () => {
            setOverridingId(account.id);
            const { error } = await supabase.rpc("admin_accept_waiver", { target_user_id: account.id });
            setOverridingId(null);
            if (error) Alert.alert(t("admin.couldntUpdate"), error.message);
            else loadAccounts();
          },
        },
      ]
    );
  };

  // Toggles admin/super-admin on another account. Only a super admin ever
  // sees these controls (server-side enforced too, in admin_set_role), and
  // a super admin can't edit their own row here — avoids locking yourself
  // out mid-session; use a different super admin's account for that.
  const setRole = (account, nextIsAdmin, nextIsSuperAdmin, label) => {
    Alert.alert(
      t("admin.setRoleTitle", label, account.name),
      t("admin.setRoleBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        {
          text: t("common.confirm"),
          onPress: async () => {
            setOverridingId(account.id);
            const { error } = await supabase.rpc("admin_set_role", {
              target_user_id: account.id,
              new_is_admin: nextIsAdmin,
              new_is_super_admin: nextIsSuperAdmin,
            });
            setOverridingId(null);
            if (error) Alert.alert(t("admin.couldntUpdateRole"), error.message);
            else loadAccounts();
          },
        },
      ]
    );
  };

  const promptAddPlayer = (gameId, rosterDef) => {
    if (Platform.OS === "ios") {
      Alert.prompt(rosterDef.label, t("admin.addPlayerFullName"), (name) => {
        if (name && name.trim()) addRosterPlayer(gameId, rosterDef.key, name.trim());
      });
    } else {
      // Android has no built-in text-prompt Alert; a real app would use a Modal + TextInput here.
      Alert.alert(rosterDef.label, t("admin.androidAddPlayerBody"));
    }
  };

  const sectionLabels = {
    games: t("admin.secGames"),
    history: t("admin.secHistory"),
    playerActivity: t("admin.secPlayerActivity"),
    notifications: t("admin.secNotifications"),
    users: t("admin.secUsers"),
    waivers: t("admin.secWaivers"),
    discounts: t("admin.secDiscounts"),
    announcements: t("admin.secAnnouncements"),
    features: t("admin.secFeatures"),
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <HeaderLogo size={26} />
          <Text style={styles.title}>{t("admin.title")}</Text>
          <NotificationBell navigation={navigation} />
        </View>
        <Text style={styles.sub}>{t("admin.subtitle")}</Text>
        <View style={styles.segment}>
          {["games", "history", "playerActivity", "notifications", "users", "waivers", "discounts", "announcements", ...(isSuperAdmin ? ["features"] : [])].map((s) => (
            <TouchableOpacity key={s} style={[styles.segBtn, section === s && styles.segBtnActive]} onPress={() => setSection(s)}>
              <Text style={[styles.segText, section === s && styles.segTextActive]}>{sectionLabels[s]}</Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>

      <View style={styles.statsRow}>
        <StatBox n={games.length} l={t("admin.statTotalGames")} />
        <StatBox n={activeUsers} l={t("admin.statActiveUsers")} />
        <StatBox n={`${enabledFeatures}/${features.length}`} l={t("admin.statFeaturesOn")} />
      </View>

      <ScrollView contentContainerStyle={{ paddingBottom: 30 }}>
        {section === "games" && (
          <>
            <Button
              title={t("admin.createGame")}
              variant="turf"
              style={{ marginHorizontal: spacing.lg, marginTop: 6, marginBottom: 4 }}
              onPress={() => navigation.navigate("GameForm", { gameId: null })}
            />
            {upcomingGames.map((g) => {
              const rosters = ROSTER_CONFIG[g.listingType || "casual"];
              return (
                <View key={g.id} style={styles.gameCard}>
                  {g.image ? <Image source={{ uri: g.image }} style={styles.gameImg} /> : (
                    <View style={styles.noImg}><Text style={{ color: "rgba(255,255,255,0.7)" }}>{t("admin.noFieldPhoto")}</Text></View>
                  )}
                  <View style={{ padding: 14 }}>
                    <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                      <Text style={styles.gameTitle}>{g.title}</Text>
                      <View style={[styles.typePill, { backgroundColor: g.listingType === "league" ? colors.turf : colors.slate }]}>
                        <Text style={styles.typePillText}>{g.listingType === "league" ? t("admin.league") : t("admin.casual")}</Text>
                      </View>
                    </View>
                    <Text style={styles.gameMeta}>{g.format} · {g.venue} · {g.date} · {g.time}</Text>

                    <View style={{ marginTop: 10 }}>
                      <OccupancyBar game={g} />
                      <Text style={styles.reservableNote}>{t("admin.onlineBooked", g.spotsFilled, g.reservableSlots ?? g.spotsTotal)}</Text>
                      {g.reservableSlots != null && g.reservableSlots !== g.spotsTotal && (
                        <Text style={styles.reservableNote}>{t("admin.fieldCapacityNote", g.spotsTotal)}</Text>
                      )}
                    </View>

                    {g.paidPlayers.length > 0 && (
                      <View style={styles.rosterGroup}>
                        <Text style={styles.rosterTitle}>{t("admin.paidPlayers")}</Text>
                        <View style={styles.chipsRow}>
                          {g.paidPlayers.map((p, i) => (
                            <View key={`${p.name}-${i}`} style={styles.mpChip}>
                              {p.avatarUrl ? (
                                <Image source={{ uri: p.avatarUrl }} style={{ width: 20, height: 20, borderRadius: 10 }} />
                              ) : (
                                <Avatar name={p.name} size={20} />
                              )}
                              <Text style={styles.mpChipText}>{p.name}</Text>
                            </View>
                          ))}
                        </View>
                      </View>
                    )}

                    {rosters.map((r) => (
                      <View key={r.key} style={styles.rosterGroup}>
                        <View style={styles.rosterHead}>
                          <Text style={styles.rosterTitle}>{r.label}</Text>
                          <Text style={styles.rosterFee}>{(g.pricing && g.pricing[r.priceKey]) || "—"}{r.unit}</Text>
                        </View>
                        <Text style={styles.rosterSub}>{r.sub}</Text>
                        <View style={styles.chipsRow}>
                          {(g[r.key] || []).map((name) => (
                            <View key={name} style={styles.mpChip}>
                              <Avatar name={name} size={20} />
                              <Text style={styles.mpChipText}>{name}</Text>
                              <TouchableOpacity onPress={() => removeRosterPlayer(g.id, r.key, name)}>
                                <Text style={{ color: colors.turf, fontSize: 13 }}> ✕</Text>
                              </TouchableOpacity>
                            </View>
                          ))}
                          <TouchableOpacity style={styles.addChip} onPress={() => promptAddPlayer(g.id, r)}>
                            <Text style={styles.addChipText}>{t("admin.addPlayer")}</Text>
                          </TouchableOpacity>
                        </View>
                      </View>
                    ))}

                    <View style={{ flexDirection: "row", gap: 8, marginTop: 12 }}>
                      <Button title={t("common.edit")} variant="outline" style={{ flex: 1, paddingVertical: 9 }} onPress={() => navigation.navigate("GameForm", { gameId: g.id })} />
                      <Button
                        title={t("common.delete")}
                        variant="danger"
                        style={{ flex: 1, paddingVertical: 9 }}
                        onPress={() => Alert.alert(t("admin.deleteListingTitle"), t("admin.deleteListingBody", g.title), [
                          { text: t("common.cancel"), style: "cancel" },
                          { text: t("common.delete"), style: "destructive", onPress: () => deleteGame(g.id) },
                        ])}
                      />
                    </View>
                  </View>
                </View>
              );
            })}
          </>
        )}

        {section === "history" && (
          <>
            {pastGames.length === 0 && (
              <Text style={{ color: colors.slate, textAlign: "center", marginTop: 24 }}>{t("admin.noPastGames")}</Text>
            )}
            {pastGames.map((g) => (
              <View key={g.id} style={[styles.gameCard, { opacity: 0.75 }]}>
                {g.image ? <Image source={{ uri: g.image }} style={styles.gameImg} /> : (
                  <View style={styles.noImg}><Text style={{ color: "rgba(255,255,255,0.7)" }}>{t("admin.noFieldPhoto")}</Text></View>
                )}
                <View style={{ padding: 14 }}>
                  <Text style={styles.gameTitle}>{g.title}</Text>
                  <Text style={styles.gameMeta}>{g.format} · {g.venue} · {g.date} · {g.time}</Text>
                  <Text style={[styles.gameMeta, { marginTop: 6 }]}>{t("admin.finalAttendance", g.spotsFilled)}</Text>
                  {g.spotsFilled > 0 && (
                    <View style={styles.chipsRow}>
                      {g.paidPlayers.map((p, i) => (
                        <View key={`paid-${p.name}-${i}`} style={styles.mpChip}>
                          {p.avatarUrl ? (
                            <Image source={{ uri: p.avatarUrl }} style={{ width: 20, height: 20, borderRadius: 10 }} />
                          ) : (
                            <Avatar name={p.name} size={20} />
                          )}
                          <Text style={styles.mpChipText}>{p.name}</Text>
                        </View>
                      ))}
                      {[...g.dropIns, ...g.leaguePlayers, ...g.substitutes].map((name, i) => (
                        <View key={`roster-${name}-${i}`} style={styles.mpChip}>
                          <Avatar name={name} size={20} />
                          <Text style={styles.mpChipText}>{name}</Text>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              </View>
            ))}
          </>
        )}

        {(section === "users" || section === "playerActivity") && usersError && (
          <View style={{ paddingHorizontal: spacing.lg, marginTop: 10 }}>
            <Text style={{ color: colors.warn, fontSize: 12.5 }}>
              {t("admin.usersLoadFailed")}: {usersError}
            </Text>
          </View>
        )}

        {section === "playerActivity" && (
          <>
            <UserFilters f={activityFilter} showSort />
            {activityFilter.list.length === 0 && (
              <Text style={{ color: colors.slate, textAlign: "center", marginTop: 24 }}>{t("admin.noPlayerActivity")}</Text>
            )}
            {activityFilter.list.map((u) => (
              <UserRow key={u.id} u={u} mode="activity" onPress={() => setSelectedUser(u)} />
            ))}
          </>
        )}

        {section === "notifications" && (
          <>
            {adminNotifications.length === 0 && (
              <Text style={{ color: colors.slate, textAlign: "center", marginTop: 24 }}>{t("admin.noNotifications")}</Text>
            )}
            {adminNotifications.map((n) => (
              <TouchableOpacity
                key={n.id}
                style={[styles.userRow, !n.read && { backgroundColor: colors.chalk }]}
                onPress={() => !n.read && markNotificationRead(n.id)}
              >
                <Avatar name={n.user?.name || "?"} size={40} bg={n.read ? colors.slate : colors.turf} />
                <View style={{ flex: 1, marginLeft: 12 }}>
                  <Text style={{ fontWeight: "700", color: colors.ink }}>
                    {t("admin.notificationBookingLine", n.user?.name || t("admin.unknownUser"), n.game?.title || t("admin.unknownGame"))}
                  </Text>
                  <Text style={{ color: colors.slate, fontSize: 12.5, marginTop: 2 }}>
                    {n.game?.game_date} · {n.game?.game_time}
                  </Text>
                </View>
                {!n.read && <View style={styles.unreadDot} />}
              </TouchableOpacity>
            ))}
          </>
        )}

        {section === "users" && (
          <>
            <UserFilters f={usersFilter} />
            {usersFilter.list.map((u) => (
              <UserRow key={u.id} u={u} onPress={() => setSelectedUser(u)} />
            ))}
          </>
        )}

        {section === "waivers" && (
          <View style={{ paddingHorizontal: spacing.lg, marginTop: 10 }}>
            <Text style={styles.waiverNote}>{t("admin.waiverNote", isSuperAdmin)}</Text>
            {loadingAccounts && <Text style={{ color: colors.slate, marginTop: 10 }}>{t("common.loading")}</Text>}
            {!loadingAccounts && accounts.length === 0 && (
              <Text style={{ color: colors.slate, marginTop: 10 }}>{t("admin.noAccountsYet")}</Text>
            )}
            {accounts.map((a) => {
              const roleLabel = a.is_super_admin ? t("admin.roleSuperAdmin") : a.is_admin ? t("admin.roleAdmin") : t("admin.rolePlayer");
              const isSelf = a.id === profile?.id;
              const busy = overridingId === a.id;
              return (
                <View key={a.id} style={styles.waiverCard}>
                  <View style={{ flexDirection: "row", alignItems: "center" }}>
                    <Avatar name={a.name} size={38} />
                    <View style={{ flex: 1, marginLeft: 12 }}>
                      <View style={{ flexDirection: "row", alignItems: "center", gap: 6 }}>
                        <Text style={{ fontWeight: "700", color: colors.ink }}>{a.name}</Text>
                        {(a.is_admin || a.is_super_admin) && (
                          <View style={[styles.roleBadge, a.is_super_admin && { backgroundColor: colors.lime }]}>
                            <Text style={[styles.roleBadgeText, a.is_super_admin && { color: colors.pitch }]}>{roleLabel}</Text>
                          </View>
                        )}
                      </View>
                      <Text style={{ fontSize: 11.5, color: a.waiver_accepted ? colors.turf : colors.warn, fontWeight: "600", marginTop: 2 }}>
                        {a.waiver_accepted ? t("admin.waiverSigned") : t("admin.waiverNotSigned")}
                      </Text>
                    </View>
                    {!a.waiver_accepted && (
                      <Button
                        title={busy ? "..." : t("admin.markAsAccepted")}
                        variant="outline"
                        disabled={busy}
                        style={{ paddingHorizontal: 12, paddingVertical: 8 }}
                        onPress={() => overrideWaiver(a)}
                      />
                    )}
                  </View>

                  {isSuperAdmin && !isSelf && (
                    <View style={styles.roleActions}>
                      {a.is_admin ? (
                        <Button
                          title={t("admin.removeAdmin")}
                          variant="danger"
                          disabled={busy}
                          style={styles.roleActionBtn}
                          onPress={() => setRole(a, false, false, t("admin.removeAdminAccessLabel"))}
                        />
                      ) : (
                        <Button
                          title={t("admin.makeAdmin")}
                          variant="outline"
                          disabled={busy}
                          style={styles.roleActionBtn}
                          onPress={() => setRole(a, true, false, t("admin.grantAdminAccessLabel"))}
                        />
                      )}
                      {a.is_super_admin && (
                        <Button
                          title={t("admin.removeSuperAdmin")}
                          variant="danger"
                          disabled={busy}
                          style={styles.roleActionBtn}
                          onPress={() => setRole(a, true, false, t("admin.removeSuperAdminLabel"))}
                        />
                      )}
                    </View>
                  )}
                  {isSuperAdmin && isSelf && (
                    <Text style={styles.selfNote}>{t("admin.selfNote")}</Text>
                  )}
                </View>
              );
            })}
          </View>
        )}

        {section === "discounts" && (
          <View style={{ paddingHorizontal: spacing.lg, marginTop: 10 }}>
            <View style={styles.waEditCard}>
              <Text style={styles.rosterTitle}>{t("admin.newDiscountTitle")}</Text>
              <TextInput
                style={styles.waInput}
                placeholder={t("admin.discountCodePlaceholder")}
                placeholderTextColor={colors.slate}
                autoCapitalize="characters"
                autoCorrect={false}
                value={newCode}
                onChangeText={setNewCode}
              />
              <View style={styles.discountTypeRow}>
                <TouchableOpacity
                  style={[styles.discountTypeBtn, newType === "percent" && styles.discountTypeBtnActive]}
                  onPress={() => setNewType("percent")}
                >
                  <Text style={[styles.discountTypeText, newType === "percent" && styles.discountTypeTextActive]}>{t("admin.discountTypePercent")}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  style={[styles.discountTypeBtn, newType === "fixed" && styles.discountTypeBtnActive]}
                  onPress={() => setNewType("fixed")}
                >
                  <Text style={[styles.discountTypeText, newType === "fixed" && styles.discountTypeTextActive]}>{t("admin.discountTypeFixed")}</Text>
                </TouchableOpacity>
              </View>
              <TextInput
                style={styles.waInput}
                placeholder={newType === "percent" ? t("admin.discountValuePercentPlaceholder") : t("admin.discountValueFixedPlaceholder")}
                placeholderTextColor={colors.slate}
                keyboardType="number-pad"
                value={newValue}
                onChangeText={setNewValue}
              />
              <TextInput
                style={styles.waInput}
                placeholder={t("admin.discountExpiresPlaceholder")}
                placeholderTextColor={colors.slate}
                autoCapitalize="none"
                value={newExpiresAt}
                onChangeText={setNewExpiresAt}
              />
              <TextInput
                style={styles.waInput}
                placeholder={t("admin.discountMaxUsesPlaceholder")}
                placeholderTextColor={colors.slate}
                keyboardType="number-pad"
                value={newMaxUses}
                onChangeText={setNewMaxUses}
              />
              <Button
                title={creatingDiscount ? "..." : t("admin.createDiscount")}
                variant="turf"
                disabled={creatingDiscount}
                style={{ marginTop: 10 }}
                onPress={createDiscount}
              />
            </View>

            {loadingDiscounts && <Text style={{ color: colors.slate, marginTop: 10 }}>{t("common.loading")}</Text>}
            {!loadingDiscounts && discounts.length === 0 && (
              <Text style={{ color: colors.slate, marginTop: 10 }}>{t("admin.noDiscountsYet")}</Text>
            )}
            {discounts.map((d) => {
              const expired = d.expires_at && new Date(d.expires_at) < new Date();
              const usedUp = d.max_uses != null && d.uses_count >= d.max_uses;
              const busy = discountBusyId === d.id;
              return (
                <View key={d.id} style={styles.waiverCard}>
                  <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
                    <View>
                      <Text style={{ fontWeight: "700", color: colors.ink, fontSize: 15 }}>{d.code}</Text>
                      <Text style={{ fontSize: 12, color: colors.turf, fontWeight: "600", marginTop: 2 }}>
                        {d.discount_type === "percent" ? t("admin.discountOffPercent", d.discount_value) : t("admin.discountOffFixed", d.discount_value)}
                      </Text>
                    </View>
                    <View style={[styles.statusBadge, { backgroundColor: colors.chalk }]}>
                      <Text style={{ fontSize: 9.5, fontWeight: "700", color: d.active && !expired && !usedUp ? colors.turf : colors.warn, textTransform: "uppercase" }}>
                        {!d.active ? t("admin.discountStatusOff") : expired ? t("admin.discountStatusExpired") : usedUp ? t("admin.discountStatusUsedUp") : t("admin.discountStatusActive")}
                      </Text>
                    </View>
                  </View>
                  <Text style={{ fontSize: 11.5, color: colors.slate, marginTop: 6 }}>
                    {t("admin.discountUses", d.uses_count, d.max_uses ?? "∞")}
                    {d.expires_at ? ` · ${t("admin.discountExpires", new Date(d.expires_at).toLocaleDateString())}` : ""}
                  </Text>
                  <View style={{ flexDirection: "row", gap: 8, marginTop: 10 }}>
                    <Button
                      title={d.active ? t("admin.discountTurnOff") : t("admin.discountTurnOn")}
                      variant="outline"
                      disabled={busy}
                      style={{ flex: 1, paddingVertical: 8 }}
                      onPress={() => toggleDiscountActive(d)}
                    />
                    <Button
                      title={t("common.delete")}
                      variant="danger"
                      disabled={busy}
                      style={{ flex: 1, paddingVertical: 8 }}
                      onPress={() => deleteDiscount(d)}
                    />
                  </View>
                </View>
              );
            })}
          </View>
        )}

        {section === "announcements" && (
          <View style={styles.waEditCard}>
            <Text style={styles.rosterTitle}>{t("admin.whatsappGroupTitle")}</Text>
            <Text style={styles.rosterSub}>{t("admin.whatsappGroupSub")}</Text>
            <Text style={[styles.rosterSub, { marginTop: 6, lineHeight: 16 }]}>{t("admin.announcementsHelp")}</Text>
            <TextInput
              style={styles.waInput}
              placeholder={t("admin.whatsappPlaceholder")}
              placeholderTextColor={colors.slate}
              autoCapitalize="none"
              value={waInput}
              onChangeText={setWaInput}
            />
            <Button
              title={savingWa ? "..." : t("common.save")}
              variant="turf"
              disabled={savingWa}
              style={{ marginTop: 10 }}
              onPress={async () => {
                setSavingWa(true);
                const result = await setWhatsappGroupUrl(waInput.trim() || null);
                setSavingWa(false);
                if (result.error) Alert.alert(t("admin.couldntUpdate"), result.error);
              }}
            />
          </View>
        )}
        {section === "features" && isSuperAdmin && features.map((f) => (
          <View key={f.id} style={[styles.featureRow, !f.enabled && { opacity: 0.5 }]}>
            <View style={styles.featureIc}><Text style={{ fontSize: 17 }}>{f.icon}</Text></View>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ fontWeight: "700", color: colors.ink }}>{f.name}</Text>
              <Text style={{ fontSize: 12, color: colors.slate, marginTop: 2 }}>{f.desc}</Text>
            </View>
            <Switch value={f.enabled} onValueChange={() => toggleFeature(f.id)} trackColor={{ true: colors.turf }} />
          </View>
        ))}
      </ScrollView>
      {selectedUser && <UserDetailModal user={selectedUser} onClose={() => setSelectedUser(null)} />}
    </SafeAreaView>
  );
}

function StatBox({ n, l }) {
  return (
    <View style={styles.statBox}>
      <Text style={styles.statN}>{n}</Text>
      <Text style={styles.statL}>{l}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.chalk },
  header: { backgroundColor: colors.pitch, padding: spacing.lg },
  headerTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  title: { color: "#fff", fontWeight: "700", fontSize: 19 },
  sub: { color: "#C9D6F5", fontSize: 12.5, marginTop: 2 },
  segment: { flexDirection: "row", backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 12, padding: 4, marginTop: 14, gap: 4 },
  segBtn: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 9 },
  segBtnActive: { backgroundColor: colors.lime },
  segText: { fontSize: 12.5, fontWeight: "700", color: "#C9D6F5" },
  segTextActive: { color: colors.pitch },
  statsRow: { flexDirection: "row", gap: 10, paddingHorizontal: spacing.lg, paddingTop: 14 },
  statBox: { flex: 1, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12, alignItems: "center" },
  statN: { fontWeight: "700", fontSize: 19, color: colors.turf },
  statL: { fontSize: 9.5, color: colors.slate, textTransform: "uppercase", marginTop: 2 },
  unreadDot: { width: 9, height: 9, borderRadius: 5, backgroundColor: colors.turf },
  gameCard: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginHorizontal: spacing.lg, marginTop: 14, overflow: "hidden" },
  gameImg: { width: "100%", height: 110 },
  noImg: { width: "100%", height: 70, backgroundColor: colors.turf, alignItems: "center", justifyContent: "center" },
  gameTitle: { fontWeight: "700", fontSize: 15, color: colors.ink },
  typePill: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  typePillText: { color: "#fff", fontSize: 9.5, fontWeight: "700", textTransform: "uppercase" },
  gameMeta: { fontSize: 12, color: colors.slate, marginTop: 2 },
  slotsLabelRow: { flexDirection: "row", justifyContent: "space-between" },
  slotsLabel: { fontSize: 11.5, color: colors.slate, fontWeight: "600" },
  slotsValue: { fontSize: 11.5, fontWeight: "700", color: colors.ink },
  track: { height: 7, borderRadius: 6, backgroundColor: colors.line, marginTop: 5, overflow: "hidden" },
  reservableNote: { fontSize: 10.5, color: colors.slate, marginTop: 4, fontStyle: "italic" },
  fill: { height: "100%", borderRadius: 6 },
  rosterGroup: { marginTop: 14, paddingTop: 12, borderTopWidth: 1.5, borderColor: colors.line, borderStyle: "dashed" },
  rosterHead: { flexDirection: "row", justifyContent: "space-between" },
  rosterTitle: { fontWeight: "700", fontSize: 13.5, color: colors.ink },
  rosterFee: { fontWeight: "700", fontSize: 13, color: colors.turf },
  rosterSub: { fontSize: 11, color: colors.slate },
  chipsRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  mpChip: { flexDirection: "row", alignItems: "center", gap: 5, backgroundColor: colors.chalk, borderRadius: 16, paddingHorizontal: 8, paddingVertical: 4 },
  mpChipText: { fontSize: 11.5, fontWeight: "600", color: colors.turf },
  addChip: { borderWidth: 1.5, borderColor: colors.line, borderStyle: "dashed", borderRadius: 16, paddingHorizontal: 10, paddingVertical: 5 },
  addChipText: { fontSize: 11.5, fontWeight: "700", color: colors.slate },
  userRow: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginHorizontal: spacing.lg, marginTop: 10, padding: 12 },
  statusBadge: { paddingHorizontal: 7, paddingVertical: 2, borderRadius: 6 },
  featureRow: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginHorizontal: spacing.lg, marginTop: 10, padding: 14 },
  featureIc: { width: 38, height: 38, borderRadius: 10, backgroundColor: colors.chalk, alignItems: "center", justifyContent: "center" },
  waEditCard: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginHorizontal: spacing.lg, marginTop: 10, padding: 14 },
  waiverNote: { fontSize: 12, color: colors.slate, lineHeight: 17 },
  waiverCard: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginTop: 10, padding: 12 },
  roleBadge: { backgroundColor: colors.turf, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 2 },
  roleBadgeText: { fontSize: 9.5, fontWeight: "700", color: "#fff", textTransform: "uppercase" },
  roleActions: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line, borderStyle: "dashed" },
  roleActionBtn: { flexGrow: 1, paddingHorizontal: 10, paddingVertical: 8 },
  selfNote: { fontSize: 11, color: colors.slate, fontStyle: "italic", marginTop: 10, paddingTop: 10, borderTopWidth: 1, borderColor: colors.line, borderStyle: "dashed" },
  waInput: { marginTop: 10, backgroundColor: colors.chalk, borderWidth: 1.5, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 13, color: colors.ink },
  discountTypeRow: { flexDirection: "row", gap: 8, marginTop: 10 },
  discountTypeBtn: { flex: 1, alignItems: "center", paddingVertical: 10, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.chalk },
  discountTypeBtnActive: { backgroundColor: colors.turf, borderColor: colors.turf },
  discountTypeText: { fontSize: 12.5, fontWeight: "700", color: colors.slate },
  discountTypeTextActive: { color: "#fff" },
});
