import React, { useEffect, useMemo, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, Modal, ScrollView, StyleSheet, Linking, ActivityIndicator } from "react-native";
import { colors, spacing, radius } from "../theme/theme";
import { Avatar, Button, confirmAction } from "./Shared";
import { useApp } from "../context/AppContext";
import { useLocale } from "../i18n/LocaleContext";

// Admin Users + Player Activity both render from the same real list
// (get_admin_user_list), so a reservation shown in Notifications is always
// reflected here too.

function fmtDate(iso) {
  if (!iso) return "—";
  return new Date(iso).toLocaleString(undefined, { month: "short", day: "numeric", year: "numeric", hour: "numeric", minute: "2-digit" });
}

const SORTS = {
  newest: (a, b) => new Date(b.createdAt) - new Date(a.createdAt),
  lastLogin: (a, b) => new Date(b.lastSignInAt || 0) - new Date(a.lastSignInAt || 0),
  lastBooking: (a, b) => new Date(b.lastBookingAt || 0) - new Date(a.lastBookingAt || 0),
  mostGames: (a, b) => b.gamesPlayed - a.gamesPlayed,
};

export function useFilteredUsers(users, defaultSort = "newest") {
  const [query, setQuery] = useState("");
  const [role, setRole] = useState("all");
  const [sort, setSort] = useState(defaultSort);
  const list = useMemo(() => {
    const q = query.trim().toLowerCase();
    const digits = q.replace(/[^0-9]/g, "");
    return users
      .filter((u) => role === "all" || (role === "admin" ? u.role !== "player" : u.role === role))
      .filter((u) => !q
        || (u.name || "").toLowerCase().includes(q)
        || (u.email || "").toLowerCase().includes(q)
        || (digits.length >= 3 && (u.phone || "").replace(/[^0-9]/g, "").includes(digits)))
      .sort(SORTS[sort]);
  }, [users, query, role, sort]);
  return { list, query, setQuery, role, setRole, sort, setSort };
}

export function UserFilters({ f, showSort }) {
  const { t } = useLocale();
  return (
    <View style={styles.filters}>
      <TextInput
        style={styles.search}
        placeholder={t("admin.searchUsers")}
        placeholderTextColor={colors.slate}
        autoCapitalize="none"
        autoCorrect={false}
        value={f.query}
        onChangeText={f.setQuery}
      />
      <View style={styles.chipRow}>
        {["all", "player", "admin"].map((r) => (
          <Chip key={r} active={f.role === r} onPress={() => f.setRole(r)} label={t(`admin.roleFilter_${r}`)} />
        ))}
      </View>
      {showSort && (
        <View style={styles.chipRow}>
          {Object.keys(SORTS).map((s) => (
            <Chip key={s} active={f.sort === s} onPress={() => f.setSort(s)} label={t(`admin.sort_${s}`)} />
          ))}
        </View>
      )}
      <Text style={styles.count}>{t("admin.usersCount", f.list.length)}</Text>
    </View>
  );
}

function Chip({ active, onPress, label }) {
  return (
    <TouchableOpacity onPress={onPress} style={[styles.chip, active && styles.chipActive]}>
      <Text style={[styles.chipText, active && styles.chipTextActive]}>{label}</Text>
    </TouchableOpacity>
  );
}

export function UserRow({ u, onPress, mode }) {
  const { t } = useLocale();
  return (
    <TouchableOpacity style={[styles.row, u.status === "suspended" && { opacity: 0.6 }]} onPress={onPress}>
      <Avatar name={u.name} uri={u.avatarUrl} size={42} bg={u.status === "suspended" ? colors.slate : colors.turf} />
      <View style={{ flex: 1, marginLeft: 12 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 6, flexWrap: "wrap" }}>
          <Text style={styles.name}>{u.name}</Text>
          {u.role !== "player" && <Badge text={t(u.role === "superAdmin" ? "admin.roleSuperAdmin" : "admin.roleAdmin")} color={colors.turf} />}
          {u.status === "suspended" && <Badge text={t("admin.suspended")} color={colors.warn} />}
          {(!u.avatarUrl || !u.phone) && <Badge text={t("admin.incomplete")} color={colors.lime} />}
        </View>
        {mode === "activity" ? (
          <>
            <Text style={styles.sub}>{t("admin.activityLogin", fmtDate(u.lastSignInAt))}</Text>
            <Text style={styles.sub}>{t("admin.activityBooking", fmtDate(u.lastBookingAt))}</Text>
            <Text style={styles.sub}>{t("admin.activityGames", u.gamesPlayed, u.gamesLastMonth, u.joined)}</Text>
          </>
        ) : (
          <>
            <Text style={styles.sub}>{u.email}</Text>
            <Text style={styles.sub}>{u.phone || t("admin.noPhone")} · {t("admin.joinedGames", u.joined, u.gamesPlayed)}</Text>
          </>
        )}
      </View>
      <Text style={{ color: colors.slate, fontSize: 18 }}>›</Text>
    </TouchableOpacity>
  );
}

function Badge({ text, color }) {
  return (
    <View style={[styles.badge, { borderColor: color }]}>
      <Text style={[styles.badgeText, { color }]}>{text}</Text>
    </View>
  );
}

export function UserDetailModal({ user, onClose }) {
  const { t } = useLocale();
  const { getUserBookings, toggleUserStatus, users } = useApp();
  const [bookings, setBookings] = useState(null);
  // Re-read from the live list so the suspend toggle reflects immediately.
  const u = user ? users.find((x) => x.id === user.id) || user : null;

  useEffect(() => {
    if (!user) return;
    setBookings(null);
    getUserBookings(user.id).then((r) => setBookings(r.ok ? r.bookings : []));
  }, [user?.id, getUserBookings]);

  if (!u) return null;
  const digits = (u.phone || "").replace(/[^0-9]/g, "");
  const waNumber = digits.length === 10 ? `1${digits}` : digits;

  return (
    <Modal visible animationType="slide" transparent onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View style={styles.sheet}>
          <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
            <View style={{ alignItems: "center" }}>
              <Avatar name={u.name} uri={u.avatarUrl} size={88} />
              <Text style={styles.detailName}>{u.name}</Text>
              <Text style={styles.sub}>{[u.position, u.level, u.city].filter(Boolean).join(" · ") || "—"}</Text>
            </View>

            <Section title={t("admin.detailContact")}>
              <Line label={t("profile.email")} value={u.email} onPress={u.email ? () => Linking.openURL(`mailto:${u.email}`) : null} />
              <Line label={t("profile.phone")} value={u.phone || t("admin.noPhone")} onPress={digits ? () => Linking.openURL(`tel:${digits}`) : null} />
              {digits ? (
                <Button title={t("admin.whatsappUser")} variant="turf" style={{ marginTop: 10, paddingVertical: 10 }}
                  onPress={() => Linking.openURL(`https://wa.me/${waNumber}`)} />
              ) : null}
            </Section>

            <Section title={t("admin.detailAccount")}>
              <Line label={t("admin.detailRole")} value={t(u.role === "superAdmin" ? "admin.roleSuperAdmin" : u.role === "admin" ? "admin.roleAdmin" : "admin.rolePlayer")} />
              <Line label={t("admin.detailStatus")} value={u.status === "suspended" ? t("admin.suspended") : t("admin.active")} />
              <Line label={t("admin.detailWaiver")} value={u.waiverAccepted ? "✅" : "❌"} />
              <Line label={t("admin.detailJoined")} value={fmtDate(u.createdAt)} />
              <Line label={t("admin.detailLastLogin")} value={fmtDate(u.lastSignInAt)} />
              <Line label={t("admin.detailLastBooking")} value={fmtDate(u.lastBookingAt)} />
              <Line label={t("admin.detailGames")} value={`${u.gamesPlayed} (${t("admin.last30", u.gamesLastMonth)})`} />
            </Section>

            <Section title={t("admin.detailBookings")}>
              {bookings === null ? <ActivityIndicator color={colors.turf} /> : bookings.length === 0 ? (
                <Text style={styles.sub}>{t("admin.noBookings")}</Text>
              ) : bookings.map((b) => (
                <View key={b.booking_id} style={styles.bookingLine}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.ink, fontWeight: "600", fontSize: 13 }}>{b.game_title}</Text>
                    <Text style={styles.sub}>{fmtDate(b.starts_at)}</Text>
                  </View>
                  <Text style={[styles.badgeText, { color: b.status === "confirmed" ? colors.turf : colors.warn }]}>
                    {t(`bookings.status_${b.status}`)}
                  </Text>
                </View>
              ))}
            </Section>

            <Button
              title={u.status === "active" ? t("admin.disable") : t("admin.enable")}
              variant={u.status === "active" ? "danger" : "outline"}
              style={{ marginTop: 16 }}
              onPress={async () => {
                const label = u.status === "active" ? t("admin.disable") : t("admin.enable");
                if (await confirmAction(`${label}: ${u.name}?`, u.status === "active" ? t("admin.disableUserBody") : "", label, t("common.cancel"), u.status === "active")) {
                  toggleUserStatus(u.id);
                }
              }}
            />
            <Button title={t("common.close")} variant="ghost" style={{ marginTop: 8 }} onPress={onClose} />
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

function Section({ title, children }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle}>{title}</Text>
      {children}
    </View>
  );
}

function Line({ label, value, onPress }) {
  const content = (
    <View style={styles.line}>
      <Text style={styles.lineLabel}>{label}</Text>
      <Text style={[styles.lineValue, onPress && { color: colors.turf, textDecorationLine: "underline" }]} selectable>{value}</Text>
    </View>
  );
  return onPress ? <TouchableOpacity onPress={onPress}>{content}</TouchableOpacity> : content;
}

const styles = StyleSheet.create({
  filters: { paddingHorizontal: spacing.lg, marginTop: 10 },
  search: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, fontSize: 13, color: colors.ink },
  chipRow: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipActive: { backgroundColor: colors.turf, borderColor: colors.turf },
  chipText: { fontSize: 12, fontWeight: "600", color: colors.slate },
  chipTextActive: { color: "#fff" },
  count: { fontSize: 11.5, color: colors.slate, marginTop: 8 },
  row: { flexDirection: "row", alignItems: "center", backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, marginHorizontal: spacing.lg, marginTop: 10, padding: 12 },
  name: { fontWeight: "700", color: colors.ink },
  sub: { fontSize: 12, color: colors.slate, marginTop: 2 },
  badge: { borderWidth: 1, borderRadius: 6, paddingHorizontal: 6, paddingVertical: 1 },
  badgeText: { fontSize: 9.5, fontWeight: "700", textTransform: "uppercase" },
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.55)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.chalk, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: "92%", width: "100%", maxWidth: 640, alignSelf: "center" },
  detailName: { fontWeight: "700", fontSize: 20, color: colors.ink, marginTop: 10 },
  section: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 14, marginTop: 14 },
  sectionTitle: { fontSize: 11, fontWeight: "700", color: colors.slate, textTransform: "uppercase", marginBottom: 6 },
  line: { flexDirection: "row", justifyContent: "space-between", paddingVertical: 6, gap: 10 },
  lineLabel: { fontSize: 12.5, color: colors.slate },
  lineValue: { fontSize: 13, color: colors.ink, fontWeight: "600", flexShrink: 1, textAlign: "right" },
  bookingLine: { flexDirection: "row", alignItems: "center", paddingVertical: 8, borderBottomWidth: 1, borderColor: colors.line },
});
