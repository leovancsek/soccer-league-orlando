import React, { useState, useCallback } from "react";
import { View, Text, FlatList, StyleSheet, TouchableOpacity, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useFocusEffect } from "@react-navigation/native";
import { useApp, isPastGame } from "../context/AppContext";
import { colors, spacing } from "../theme/theme";
import { TicketCard, Button, HeaderLogo, NotificationBell, notify, confirmAction } from "../components/Shared";
import { useLocale } from "../i18n/LocaleContext";

// Two tabs: Upcoming (active bookings for games that haven't started, with
// Message + Cancel) and History (played, cancelled and refunded bookings,
// read-only). A cancelled booking is never removed, only moved to History.
export default function BookingsScreen({ navigation }) {
  const { t } = useLocale();
  const { games, myBookingHistory, cancelBooking, getCancelPolicy, openOrCreateConversation, refreshGames } = useApp();
  const [tab, setTab] = useState("upcoming");
  const [busyGameId, setBusyGameId] = useState(null);

  useFocusEffect(useCallback(() => { refreshGames(); }, [refreshGames]));

  const rows = myBookingHistory
    .map((b) => ({ ...b, game: games.find((g) => g.id === b.gameId) }))
    .filter((b) => b.game);
  const hasStarted = (g) => (g.startsAt ? new Date(g.startsAt).getTime() <= Date.now() : isPastGame(g));
  const upcoming = rows
    .filter((b) => b.status === "confirmed" && !hasStarted(b.game))
    .sort((a, b) => new Date(a.game.startsAt) - new Date(b.game.startsAt));
  const history = rows
    .filter((b) => b.status !== "confirmed" || hasStarted(b.game))
    .sort((a, b) => new Date(b.game.startsAt) - new Date(a.game.startsAt));

  const handleMessage = async (game) => {
    const convo = await openOrCreateConversation(game);
    if (!convo) return;
    navigation.navigate("Messages", { screen: "Chat", params: { conversationId: convo.id } });
  };

  const handleCancel = async (game) => {
    setBusyGameId(game.id);
    const policy = await getCancelPolicy(game.id);
    setBusyGameId(null);
    if (policy.error) { notify(t("bookings.couldntCancel"), policy.error); return; }
    const ok = await confirmAction(
      t("bookings.cancelTitle"),
      policy.refundEligible ? t("bookings.cancelRefundBody", policy.refundWindowHours) : t("bookings.cancelNoRefundBody", policy.refundWindowHours),
      t("bookings.cancelConfirm"),
      t("bookings.keep"),
      true,
    );
    if (!ok) return;
    setBusyGameId(game.id);
    const result = await cancelBooking(game.id);
    setBusyGameId(null);
    if (result.error) notify(t("bookings.couldntCancel"), result.error);
    else if (result.refunded) notify(t("bookings.cancelledTitle"), t("bookings.cancelledRefundBody"));
    else notify(t("bookings.cancelledTitle"), t("bookings.cancelledNoRefundBody"));
  };

  const statusLabel = (b) => {
    if (b.status === "refunded") return { text: t("bookings.statusRefunded"), color: colors.turf };
    if (b.status === "cancelled") return { text: t("bookings.statusCancelled"), color: colors.warn };
    return { text: t("bookings.statusPlayed"), color: colors.slate };
  };

  const data = tab === "upcoming" ? upcoming : history;

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <View style={styles.headerTop}>
          <HeaderLogo size={26} />
          <Text style={styles.title}>{t("bookings.title")}</Text>
          <NotificationBell navigation={navigation} />
        </View>
        <View style={styles.segment}>
          {["upcoming", "history"].map((s) => (
            <TouchableOpacity key={s} style={[styles.segBtn, tab === s && styles.segBtnActive]} onPress={() => setTab(s)}>
              <Text style={[styles.segText, tab === s && styles.segTextActive]}>
                {s === "upcoming" ? t("bookings.tabUpcoming", upcoming.length) : t("bookings.tabHistory", history.length)}
              </Text>
            </TouchableOpacity>
          ))}
        </View>
      </View>
      <FlatList
        data={data}
        keyExtractor={(b) => String(b.id)}
        ListEmptyComponent={<Text style={styles.empty}>{tab === "upcoming" ? t("bookings.empty") : t("bookings.emptyHistory")}</Text>}
        renderItem={({ item }) => {
          const g = item.game;
          const onPress = () => navigation.navigate("Games", { screen: "GameDetail", params: { gameId: g.id } });
          if (tab === "history") {
            const s = statusLabel(item);
            return (
              <View style={{ opacity: 0.85 }}>
                <TicketCard game={g} onPress={onPress} />
                <View style={styles.statusRow}>
                  <Text style={[styles.statusText, { color: s.color }]}>{s.text}</Text>
                  {item.status === "refunded" && item.refundAmountCents ? (
                    <Text style={styles.statusSub}>{t("bookings.refundedAmount", (item.refundAmountCents / 100).toFixed(2))}</Text>
                  ) : null}
                </View>
              </View>
            );
          }
          return (
            <View>
              <TicketCard game={g} onPress={onPress} />
              <View style={styles.actions}>
                <Button title={t("common.message")} variant="outline" style={{ flex: 1 }} onPress={() => handleMessage(g)} />
                {busyGameId === g.id ? (
                  <View style={{ flex: 1, alignItems: "center", justifyContent: "center" }}><ActivityIndicator color={colors.warn} /></View>
                ) : (
                  <Button title={t("common.cancel")} variant="danger" style={{ flex: 1 }} onPress={() => handleCancel(g)} />
                )}
              </View>
            </View>
          );
        }}
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.chalk },
  header: { backgroundColor: colors.pitch, padding: spacing.lg },
  headerTop: { flexDirection: "row", alignItems: "center", gap: 10 },
  title: { color: "#fff", fontWeight: "700", fontSize: 19 },
  segment: { flexDirection: "row", backgroundColor: "rgba(255,255,255,0.08)", borderRadius: 12, padding: 4, marginTop: 14, gap: 4 },
  segBtn: { flex: 1, alignItems: "center", paddingVertical: 9, borderRadius: 9 },
  segBtnActive: { backgroundColor: colors.lime },
  segText: { fontSize: 12.5, fontWeight: "700", color: "#C9D6F5" },
  segTextActive: { color: colors.pitch },
  empty: { textAlign: "center", color: colors.slate, marginTop: 60, paddingHorizontal: 30 },
  actions: { flexDirection: "row", gap: 10, marginHorizontal: spacing.lg, marginTop: -4, marginBottom: 14 },
  statusRow: { flexDirection: "row", alignItems: "center", gap: 8, marginHorizontal: spacing.lg, marginTop: -4, marginBottom: 14 },
  statusText: { fontSize: 12, fontWeight: "700", textTransform: "uppercase" },
  statusSub: { fontSize: 12, color: colors.slate },
});
