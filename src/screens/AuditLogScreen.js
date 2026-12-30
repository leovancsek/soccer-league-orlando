import React, { useCallback, useEffect, useState } from "react";
import { View, Text, TextInput, TouchableOpacity, FlatList, StyleSheet, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { supabase } from "../lib/supabase";
import { colors, spacing, radius } from "../theme/theme";
import { useLocale } from "../i18n/LocaleContext";

// Audit log viewer (Admin → Features → Logs). Entries are written by
// database triggers (see migration 0026) and are readable by super admins
// only. Retention is short (24h, purged daily), so this is a "what just
// happened" view, not long-term history.

const PAGE = 50;
const ENTITIES = ["all", "games", "bookings", "profiles", "game_rosters", "discount_codes", "app_settings", "app_config", "user_reports"];
// Columns that are noise in a human-readable diff.
const HIDDEN_FIELDS = new Set(["id", "created_at", "stripe_checkout_session_id", "pricing", "image_url", "waiver_smartwaiver_id"]);

function fmtValue(v) {
  if (v === null || v === undefined || v === "") return "—";
  if (typeof v === "boolean") return v ? "yes" : "no";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  return s.length > 60 ? `${s.slice(0, 57)}…` : s;
}

function fmtTime(iso) {
  const d = new Date(iso);
  return d.toLocaleString([], { month: "short", day: "numeric", hour: "numeric", minute: "2-digit" });
}

function changeLines(entry) {
  const c = entry.changes || {};
  if (entry.action !== "update") return [];
  return Object.entries(c)
    .filter(([k]) => !HIDDEN_FIELDS.has(k))
    .map(([k, pair]) => `${k}: ${fmtValue(pair?.[0])} → ${fmtValue(pair?.[1])}`);
}

export default function AuditLogScreen({ navigation }) {
  const { t } = useLocale();
  const [entity, setEntity] = useState("all");
  const [query, setQuery] = useState("");
  const [rows, setRows] = useState([]);
  const [loading, setLoading] = useState(false);
  const [done, setDone] = useState(false);
  const [error, setError] = useState(null);

  const load = useCallback(async (reset) => {
    setLoading(true);
    setError(null);
    const from = reset ? 0 : rows.length;
    let q = supabase
      .from("audit_log")
      .select("id, created_at, actor_name, action, entity, entity_id, label, changes")
      .order("created_at", { ascending: false })
      .range(from, from + PAGE - 1);
    if (entity !== "all") q = q.eq("entity", entity);
    const term = query.trim().replace(/[,()%]/g, " ");
    if (term) q = q.or(`label.ilike.%${term}%,actor_name.ilike.%${term}%`);
    const { data, error: err } = await q;
    setLoading(false);
    if (err) { setError(err.message); return; }
    setRows((prev) => (reset ? data : [...prev, ...data]));
    setDone((data || []).length < PAGE);
  }, [entity, query, rows.length]);

  // Reload from the top whenever the filter or search changes.
  useEffect(() => {
    const h = setTimeout(() => load(true), 250);
    return () => clearTimeout(h);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [entity, query]);

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <TouchableOpacity onPress={() => navigation.goBack()} hitSlop={10}>
          <Text style={styles.back}>‹ {t("logs.back")}</Text>
        </TouchableOpacity>
        <Text style={styles.title}>{t("logs.title")}</Text>
        <Text style={styles.sub}>{t("logs.subtitle")}</Text>
      </View>

      <View style={{ padding: spacing.lg, paddingBottom: 6 }}>
        <TextInput
          style={styles.search}
          value={query}
          onChangeText={setQuery}
          placeholder={t("logs.search")}
          placeholderTextColor={colors.slate}
          autoCapitalize="none"
        />
        <View style={styles.chips}>
          {ENTITIES.map((e) => (
            <TouchableOpacity key={e} style={[styles.chip, entity === e && styles.chipActive]} onPress={() => setEntity(e)}>
              <Text style={[styles.chipText, entity === e && styles.chipTextActive]}>{t(`logs.entity_${e}`)}</Text>
            </TouchableOpacity>
          ))}
        </View>
        {error ? <Text style={styles.error}>{error}</Text> : null}
      </View>

      <FlatList
        data={rows}
        keyExtractor={(r) => String(r.id)}
        contentContainerStyle={{ paddingHorizontal: spacing.lg, paddingBottom: 30 }}
        ListEmptyComponent={!loading ? <Text style={styles.empty}>{t("logs.empty")}</Text> : null}
        renderItem={({ item }) => {
          const lines = changeLines(item);
          return (
            <View style={styles.row}>
              <View style={styles.rowTop}>
                <Text style={styles.what}>
                  <Text style={styles.actor}>{item.actor_name || "System"}</Text>
                  {" "}{t(`logs.action_${item.action}`)}{" "}
                  <Text style={styles.entityTag}>{t(`logs.entity_${item.entity}`)}</Text>
                </Text>
                <Text style={styles.time}>{fmtTime(item.created_at)}</Text>
              </View>
              {item.label ? <Text style={styles.label}>{item.label}</Text> : null}
              {lines.slice(0, 6).map((l, i) => <Text key={i} style={styles.change}>{l}</Text>)}
              {lines.length > 6 ? <Text style={styles.change}>{t("logs.moreChanges", lines.length - 6)}</Text> : null}
            </View>
          );
        }}
        ListFooterComponent={
          loading ? <ActivityIndicator color={colors.turf} style={{ marginTop: 16 }} /> :
          !done && rows.length > 0 ? (
            <TouchableOpacity style={styles.more} onPress={() => load(false)}>
              <Text style={styles.moreText}>{t("logs.loadMore")}</Text>
            </TouchableOpacity>
          ) : null
        }
      />
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.chalk },
  header: { backgroundColor: colors.pitch, padding: spacing.lg },
  back: { color: colors.lime, fontWeight: "700", marginBottom: 8 },
  title: { color: "#fff", fontWeight: "700", fontSize: 19 },
  sub: { color: "#C9D6F5", fontSize: 12.5, marginTop: 2 },
  search: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md || 10, padding: 10, color: colors.ink },
  chips: { flexDirection: "row", flexWrap: "wrap", gap: 6, marginTop: 10 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  chipActive: { backgroundColor: colors.lime, borderColor: colors.lime },
  chipText: { fontSize: 12, color: colors.slate, fontWeight: "600" },
  chipTextActive: { color: colors.pitch },
  error: { color: colors.warn, marginTop: 8 },
  empty: { color: colors.slate, textAlign: "center", marginTop: 30 },
  row: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 12, padding: 12, marginTop: 8 },
  rowTop: { flexDirection: "row", justifyContent: "space-between", gap: 8 },
  what: { flex: 1, color: colors.ink, fontSize: 13 },
  actor: { fontWeight: "700" },
  entityTag: { fontWeight: "700", color: colors.turf },
  time: { color: colors.slate, fontSize: 11.5 },
  label: { color: colors.ink, marginTop: 4, fontSize: 13 },
  change: { color: colors.slate, fontSize: 12, marginTop: 2 },
  more: { alignItems: "center", padding: 14 },
  moreText: { color: colors.turf, fontWeight: "700" },
});
