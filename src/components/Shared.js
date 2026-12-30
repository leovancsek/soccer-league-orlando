import React from "react";
import { View, Text, Image, StyleSheet, TouchableOpacity, Platform, Alert } from "react-native";
import { LinearGradient } from "expo-linear-gradient";
import { colors, radius, spacing } from "../theme/theme";
import { useLocale } from "../i18n/LocaleContext";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";

// react-native-web's Alert.alert is a no-op stub — on web it silently
// swallows every message (errors included), making failures look like
// nothing happened. Fall back to window.alert there so they're still seen.
export function notify(title, message) {
  if (Platform.OS === "web") {
    if (typeof window !== "undefined") window.alert(message ? `${title}\n\n${message}` : title);
    return;
  }
  Alert.alert(title, message);
}

// Yes/no confirmation that also works on web (Alert.alert buttons are a
// no-op under react-native-web). Resolves true only if confirmed.
export function confirmAction(title, message, confirmText, cancelText, destructive) {
  if (Platform.OS === "web") {
    return Promise.resolve(typeof window !== "undefined" && window.confirm(message ? `${title}\n\n${message}` : title));
  }
  return new Promise((resolve) => {
    Alert.alert(title, message, [
      { text: cancelText, style: "cancel", onPress: () => resolve(false) },
      { text: confirmText, style: destructive ? "destructive" : "default", onPress: () => resolve(true) },
    ], { cancelable: true, onDismiss: () => resolve(false) });
  });
}

// The badge is portrait (not square) — this is its actual width/height
// ratio, used everywhere it's displayed so it never gets squished.
const LOGO_ASPECT = 326 / 400;

// Full-bleed blue gradient + centered logo, used behind all auth screens
// (login/register/forgot/reset) — the app's main tabs use the dark navy
// theme instead (see theme.js), this gradient is reserved for auth only.
export function AuthBackground({ children, logoHeight = 110 }) {
  return (
    <LinearGradient colors={[colors.turf, colors.pitch]} style={styles.authBg}>
      <View style={styles.authLogoWrap}>
        <Image
          source={require("../../assets/logo-mark.png")}
          style={{ width: logoHeight * LOGO_ASPECT, height: logoHeight }}
        />
      </View>
      {children}
    </LinearGradient>
  );
}

export function initials(name) {
  return String(name || "?").trim().split(/\s+/).map((w) => w[0] || "").slice(0, 2).join("").toUpperCase() || "?";
}

export function HeaderLogo({ size = 30, style }) {
  return (
    <Image
      source={require("../../assets/logo-mark.png")}
      style={[{ width: size * LOGO_ASPECT, height: size }, style]}
    />
  );
}

// Admin-only booking-confirmation feed, surfaced as a bell next to the
// logo on every tab's header (not just the Admin tab) so an admin never
// has to hunt for it; non-admins never see it.
export function NotificationBell({ navigation, style }) {
  const { adminNotifications } = useApp();
  const { profile } = useAuth();
  const isAdmin = !!(profile?.is_admin || profile?.is_super_admin);
  if (!isAdmin) return null;
  const unread = adminNotifications.filter((n) => !n.read).length;
  return (
    <TouchableOpacity
      style={[bellStyles.bellBtn, style]}
      onPress={() => navigation.navigate("Admin", { screen: "AdminHome", params: { section: "notifications" } })}
      accessibilityLabel="Notifications"
    >
      <Text style={bellStyles.bellIcon}>🔔</Text>
      {unread > 0 && (
        <View style={bellStyles.bellBadge}>
          <Text style={bellStyles.bellBadgeText}>{unread > 9 ? "9+" : unread}</Text>
        </View>
      )}
    </TouchableOpacity>
  );
}

const bellStyles = StyleSheet.create({
  bellBtn: { marginLeft: "auto", padding: 6 },
  bellIcon: { fontSize: 20 },
  bellBadge: {
    position: "absolute", top: 0, right: 0, minWidth: 16, height: 16, borderRadius: 8,
    backgroundColor: "#e5484d", alignItems: "center", justifyContent: "center", paddingHorizontal: 3,
  },
  bellBadgeText: { color: "#fff", fontSize: 10, fontWeight: "700" },
});

export function Avatar({ name, size = 36, bg = colors.turf, color = "#fff", uri }) {
  if (uri) {
    return <Image source={{ uri }} style={{ width: size, height: size, borderRadius: size / 2 }} />;
  }
  return (
    <View style={[styles.avatar, { width: size, height: size, borderRadius: size / 2, backgroundColor: bg }]}>
      <Text style={{ color, fontWeight: "700", fontSize: size * 0.34 }}>{initials(name)}</Text>
    </View>
  );
}

export function Badge({ children, bg = colors.turf, color = "#fff", style }) {
  return (
    <View style={[styles.badge, { backgroundColor: bg }, style]}>
      <Text style={{ color, fontWeight: "700", fontSize: 11 }}>{children}</Text>
    </View>
  );
}

export function Button({ title, onPress, variant = "primary", style, disabled }) {
  const variants = {
    primary: { bg: colors.lime, color: colors.pitch },
    turf: { bg: colors.turf, color: "#fff" },
    // White text + bright border: the old turf-on-navy outline was nearly invisible.
    outline: { bg: "transparent", color: colors.ink, borderColor: colors.turfLight },
    danger: { bg: "transparent", color: colors.warn, borderColor: colors.warn },
    ghost: { bg: "transparent", color: colors.slate },
  };
  const v = variants[variant];
  return (
    <TouchableOpacity
      disabled={disabled}
      onPress={onPress}
      style={[
        styles.btn,
        { backgroundColor: v.bg, borderColor: v.borderColor || "transparent", opacity: disabled ? 0.5 : 1 },
        style,
      ]}
    >
      <Text style={{ color: v.color, fontWeight: "700", fontSize: 14 }}>{title}</Text>
    </TouchableOpacity>
  );
}

// Occupancy against the game's TOTAL capacity, counting players who hold a
// spot outside online booking (monthly members, i.e. spotsTotal minus
// reservableSlots) as already occupied. E.g. 24 total, 4 open online, 1
// booked -> 21/24 (87.5%), not 1/4 (25%).
export function gameOccupancy(game) {
  const total = game.spotsTotal || 0;
  const reservable = game.reservableSlots ?? total;
  const occupied = Math.min(total, Math.max(0, total - reservable) + (game.spotsFilled || 0));
  const left = Math.max(0, reservable - (game.spotsFilled || 0));
  const pct = total > 0 ? (occupied / total) * 100 : 0;
  return { total, reservable, occupied, left, pct };
}

export function OccupancyBar({ game, style }) {
  const { t } = useLocale();
  const { total, occupied, left, pct } = gameOccupancy(game);
  const pctLabel = Number.isInteger(pct) ? pct : pct.toFixed(1);
  return (
    <View style={style}>
      <View style={styles.occRow}>
        <Text style={styles.occLabel}>{t("games.occupancy", occupied, total, pctLabel)}</Text>
        <Text style={[styles.occLeft, left <= 2 && { color: colors.warn }]}>
          {left <= 0 ? t("games.full") : t("games.spotsLeft", left)}
        </Text>
      </View>
      <View style={styles.occTrack}>
        <View style={[styles.occFill, { width: `${Math.min(100, pct)}%`, backgroundColor: left <= 0 ? colors.warn : colors.lime }]} />
      </View>
    </View>
  );
}

function formatPrice(price) {
  if (price == null) return "";
  const str = String(price).trim();
  return str.startsWith("$") ? str : `$${str}`;
}

export function TicketCard({ game, onPress }) {
  const { t } = useLocale();
  return (
    <TouchableOpacity style={styles.ticket} onPress={onPress} activeOpacity={0.85}>
      {game.image ? <Image source={{ uri: game.image }} style={styles.ticketImg} /> : null}
      <View style={styles.ticketTop}>
        <View style={styles.row}>
          <View style={{ flex: 1 }}>
            <Badge bg={game.listingType === "league" ? colors.lime : colors.turf} color={game.listingType === "league" ? colors.pitch : "#fff"}>
              {game.format}{game.listingType === "league" ? " · League" : ""}
            </Badge>
            <Text style={styles.title}>{game.title}</Text>
            <Text style={styles.muted}>📍 {game.venue}{game.fieldNumber ? ` · Field ${game.fieldNumber}` : ""}</Text>
            {(game.hasReferee || game.hasCamera || game.hasJerseys || game.hasVests) && (
              <View style={styles.extrasRow}>
                {game.hasReferee && (
                  <View style={styles.extraPill}>
                    <Text style={styles.extraIcon}>🧑‍⚖️</Text>
                    <Text style={styles.extraLabel}>{t("gameForm.refereeLabel")}</Text>
                  </View>
                )}
                {game.hasCamera && (
                  <View style={styles.extraPill}>
                    <Text style={styles.extraIcon}>🎥</Text>
                    <Text style={styles.extraLabel}>{t("gameForm.cameraLabel")}</Text>
                  </View>
                )}
                {game.hasJerseys && (
                  <View style={styles.extraPill}>
                    <Text style={styles.extraIcon}>👕</Text>
                    <Text style={styles.extraLabel}>{t("gameForm.jerseysShort")}</Text>
                  </View>
                )}
                {game.hasVests && (
                  <View style={styles.extraPill}>
                    <Text style={styles.extraIcon}>🦺</Text>
                    <Text style={styles.extraLabel}>{t("gameForm.vestsShort")}</Text>
                  </View>
                )}
              </View>
            )}
          </View>
        </View>
        <OccupancyBar game={game} style={{ marginTop: 12 }} />
        <View style={styles.metaRow}>
          <View>
            <Text style={styles.day}>{game.date}</Text>
            <Text style={styles.time}>{game.time}</Text>
          </View>
          <Text style={styles.price}>{formatPrice(game.price)}</Text>
        </View>
      </View>
      <View style={styles.ticketBottom}>
        <View style={styles.orgRow}>
          <Avatar name={game.organizer.name} size={26} />
          <Text style={styles.orgText}>{game.organizer.name} · ★ {game.organizer.rating}</Text>
        </View>
        <Text style={styles.levelTag}>{game.level}</Text>
      </View>
    </TouchableOpacity>
  );
}

const styles = StyleSheet.create({
  authBg: { flex: 1 },
  authLogoWrap: { alignItems: "center", paddingTop: 50, paddingBottom: 10 },
  avatar: { alignItems: "center", justifyContent: "center" },
  badge: { alignSelf: "flex-start", paddingHorizontal: 9, paddingVertical: 4, borderRadius: 6, marginBottom: 6 },
  btn: { paddingVertical: 14, borderRadius: radius.md, alignItems: "center", borderWidth: 1.5 },
  ticket: { backgroundColor: colors.card, marginHorizontal: spacing.lg, marginVertical: 8, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, overflow: "hidden" },
  ticketImg: { width: "100%", height: 120 },
  ticketTop: { padding: 14 },
  row: { flexDirection: "row", justifyContent: "space-between" },
  title: { fontSize: 16, fontWeight: "700", color: colors.ink },
  muted: { color: colors.slate, fontSize: 12.5, marginTop: 3 },
  extrasRow: { flexDirection: "row", gap: 8, marginTop: 6, flexWrap: "wrap" },
  extraPill: { flexDirection: "row", alignItems: "center", gap: 4, backgroundColor: colors.chalk, borderRadius: 8, paddingHorizontal: 7, paddingVertical: 3 },
  extraIcon: { fontSize: 12 },
  extraLabel: { fontSize: 11, color: colors.slate, fontWeight: "600" },
  occRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  occLabel: { fontSize: 11.5, fontWeight: "600", color: colors.slate },
  occLeft: { fontSize: 11.5, fontWeight: "700", color: colors.ink },
  occTrack: { height: 7, borderRadius: 6, backgroundColor: colors.line, marginTop: 5, overflow: "hidden" },
  occFill: { height: "100%", borderRadius: 6 },
  metaRow: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", marginTop: 12, paddingTop: 12, borderTopWidth: 1, borderColor: colors.line, borderStyle: "dashed" },
  day: { fontSize: 10, color: colors.slate, textTransform: "uppercase" },
  time: { fontSize: 13, fontWeight: "700", color: colors.ink },
  price: { fontSize: 15, fontWeight: "700", color: colors.lime },
  ticketBottom: { flexDirection: "row", justifyContent: "space-between", alignItems: "center", padding: 12, backgroundColor: colors.chalk },
  orgRow: { flexDirection: "row", alignItems: "center", gap: 8 },
  orgText: { fontSize: 12.5, color: colors.slate },
  levelTag: { fontSize: 11, color: colors.slate, fontWeight: "600" },
});
