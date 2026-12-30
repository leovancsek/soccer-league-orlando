import React, { useState } from "react";
import { View, Text, TextInput, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, Alert, Linking } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import { useAuth } from "../context/AuthContext";
import { useLocale } from "../i18n/LocaleContext";
import { SUPPORTED_LOCALES } from "../i18n/translations";
import { supabase } from "../lib/supabase";
import { colors, spacing, radius } from "../theme/theme";
import { Avatar, Button, notify } from "../components/Shared";

const LANG_KEY = { en: "english", es: "spanish", pt: "portuguese" };

// Support line: opens WhatsApp with a prefilled message.
const SUPPORT_WHATSAPP = "14074590279";

const POSITIONS = ["Goalkeeper", "Defender", "Midfielder", "Forward"];
const LEVELS = ["Beginner", "Intermediate", "Advanced"];

export default function ProfileScreen() {
  const { session, profile, updateProfile, logout, deleteAccount } = useAuth();
  const { t, locale, setLocale } = useLocale();
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [form, setForm] = useState(profile);
  const [emailInput, setEmailInput] = useState("");
  const currentEmail = session?.user?.email || "";

  if (!profile) {
    return (
      <SafeAreaView style={[styles.container, { alignItems: "center", justifyContent: "center" }]}>
        <ActivityIndicator size="large" color={colors.turf} />
      </SafeAreaView>
    );
  }

  const startEdit = () => { setForm(profile); setEmailInput(currentEmail); setEditing(true); };

  const openSupport = () => {
    const text = encodeURIComponent(t("profile.supportMessage", profile.name));
    Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP}?text=${text}`).catch(() =>
      notify(t("profile.supportUnavailable"), "+1 (407) 459-0279"));
  };

  // Profile photos must be an actual headshot — taken live with the front
  // (selfie) camera, never picked from the library — so every player's
  // photo is a real, current, centered face shot. The square aspect crop
  // forces the user to center their face in the frame before confirming.
  const pickAvatar = () => {
    Alert.alert(
      t("profile.headshotPromptTitle"),
      t("profile.headshotPromptBody"),
      [
        { text: t("common.cancel"), style: "cancel" },
        { text: t("profile.headshotPromptContinue"), onPress: takeHeadshot },
      ]
    );
  };

  const takeHeadshot = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) {
      Alert.alert(t("profile.cameraPermissionTitle"), t("profile.cameraPermissionBody"));
      return;
    }
    const result = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      cameraType: ImagePicker.CameraType.front,
      quality: 0.7,
      allowsEditing: true,
      aspect: [1, 1],
    });
    if (result.canceled || !result.assets?.[0]) return;

    setUploadingAvatar(true);
    try {
      const uri = result.assets[0].uri;
      const response = await fetch(uri);
      const arrayBuffer = await response.arrayBuffer();
      const path = `${session.user.id}/avatar.jpg`;

      const { error: uploadError } = await supabase.storage
        .from("avatars")
        .upload(path, arrayBuffer, { contentType: "image/jpeg", upsert: true });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from("avatars").getPublicUrl(path);
      // Cache-bust so the new photo shows immediately instead of a stale CDN copy.
      const avatar_url = `${data.publicUrl}?t=${Date.now()}`;

      const { error: saveError } = await updateProfile({ avatar_url });
      if (saveError) throw new Error(saveError);
    } catch (err) {
      Alert.alert(t("profile.couldntUpdatePhoto"), err.message);
    } finally {
      setUploadingAvatar(false);
    }
  };
  const save = async () => {
    setSaving(true);
    const phone = (form.phone || "").trim();
    if (phone && phone.replace(/[^0-9]/g, "").length < 10) {
      setSaving(false);
      notify(t("profile.invalidPhoneTitle"), t("profile.invalidPhoneBody"));
      return;
    }
    const { error } = await updateProfile({
      name: form.name, position: form.position, level: form.level, city: form.city, bio: form.bio,
      phone: phone || null,
    });
    if (error) { setSaving(false); notify("Couldn't save changes", error); return; }
    // Email lives in Supabase Auth, not the profile row. Changing it sends a
    // confirmation link; the new address only takes effect once confirmed.
    const nextEmail = emailInput.trim().toLowerCase();
    if (nextEmail && nextEmail !== currentEmail.toLowerCase()) {
      const { error: emailError } = await supabase.auth.updateUser({ email: nextEmail });
      if (emailError) { setSaving(false); notify(t("profile.emailChangeFailed"), emailError.message); return; }
      notify(t("profile.emailChangeTitle"), t("profile.emailChangeBody", nextEmail));
    }
    setSaving(false);
    setEditing(false);
  };

  // Two sequential confirmations — this is permanent and irreversible, and
  // Apple explicitly expects a real in-app deletion flow, not a dead end.
  const confirmDeleteAccount = () => {
    Alert.alert(
      "Delete your account?",
      "This permanently deletes your profile, bookings, and messages. This can't be undone.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Continue", style: "destructive", onPress: confirmDeleteAccountFinal },
      ]
    );
  };
  const confirmDeleteAccountFinal = () => {
    Alert.alert(
      "Are you absolutely sure?",
      "Your account and all of its data will be deleted immediately and permanently.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Delete my account", style: "destructive", onPress: handleDeleteAccount },
      ]
    );
  };
  const handleDeleteAccount = async () => {
    setDeleting(true);
    const { error } = await deleteAccount();
    setDeleting(false);
    if (error) Alert.alert("Couldn't delete account", error);
  };

  if (editing) {
    return (
      <SafeAreaView style={styles.container}>
        <View style={styles.header}><Text style={styles.headerTitle}>Edit profile</Text></View>
        <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
          <Field label="Full name" value={form.name} onChangeText={(v) => setForm({ ...form, name: v })} />
          <FieldLabel>Position</FieldLabel>
          <ChipRow options={POSITIONS} value={form.position} onChange={(v) => setForm({ ...form, position: v })} />
          <FieldLabel>Skill level</FieldLabel>
          <ChipRow options={LEVELS} value={form.level} onChange={(v) => setForm({ ...form, level: v })} />
          <Field label="City" value={form.city} onChangeText={(v) => setForm({ ...form, city: v })} />
          <Field
            label={t("profile.phone")}
            value={form.phone || ""}
            placeholder="+1 (407) 555-0123"
            keyboardType="phone-pad"
            onChangeText={(v) => setForm({ ...form, phone: v })}
          />
          <Field
            label={t("profile.email")}
            value={emailInput}
            autoCapitalize="none"
            autoCorrect={false}
            keyboardType="email-address"
            onChangeText={setEmailInput}
          />
          <FieldLabel>Bio</FieldLabel>
          <TextInput
            style={[styles.input, { height: 90, textAlignVertical: "top" }]}
            multiline
            value={form.bio}
            onChangeText={(v) => setForm({ ...form, bio: v })}
          />
          <Button title={saving ? "Saving..." : "Save changes"} disabled={saving} onPress={save} style={{ marginTop: 20 }} />
          <Button title="Cancel" variant="ghost" style={{ marginTop: 10 }} onPress={() => setEditing(false)} />
        </ScrollView>
      </SafeAreaView>
    );
  }

  return (
    <SafeAreaView style={styles.container}>
      <ScrollView>
        <View style={styles.hero}>
          <TouchableOpacity style={styles.avatarWrap} onPress={pickAvatar} disabled={uploadingAvatar}>
            <Avatar name={profile.name} size={84} bg={colors.lime} color={colors.pitch} uri={profile.avatar_url} />
            <View style={styles.avatarEditBadge}>
              {uploadingAvatar ? (
                <ActivityIndicator size="small" color="#fff" />
              ) : (
                <Text style={{ fontSize: 13 }}>📷</Text>
              )}
            </View>
          </TouchableOpacity>
          <Text style={styles.name}>{profile.name}</Text>
          <Text style={styles.subline}>{profile.position} · {profile.level} · {profile.city}</Text>
          <View style={styles.scoreboard}>
            <Stat n={profile.games_played} l="Games" />
            <Stat n={profile.rating} l="Rating" />
            <Stat n={profile.wins} l="Wins" />
          </View>
        </View>
        <View style={styles.pad}>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>About</Text>
            <Text style={{ fontSize: 14, lineHeight: 20, color: colors.ink }}>{profile.bio}</Text>
          </View>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t("profile.contact")}</Text>
            <Text style={{ fontSize: 14, color: colors.ink }}>✉️  {currentEmail}</Text>
            <Text style={{ fontSize: 14, color: profile.phone ? colors.ink : colors.slate, marginTop: 6 }}>
              📞  {profile.phone || t("profile.noPhone")}
            </Text>
          </View>
          <TouchableOpacity style={[styles.card, styles.supportCard]} onPress={openSupport}>
            <Text style={{ fontSize: 22 }}>💬</Text>
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={{ fontWeight: "700", color: colors.ink }}>{t("profile.support")}</Text>
              <Text style={{ fontSize: 12, color: colors.slate, marginTop: 2 }}>{t("profile.supportSub")}</Text>
            </View>
            <Text style={{ color: colors.turf, fontSize: 18 }}>›</Text>
          </TouchableOpacity>
          <View style={styles.card}>
            <Text style={styles.cardLabel}>{t("language.title")}</Text>
            <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginTop: 8 }}>
              {SUPPORTED_LOCALES.map((l) => (
                <TouchableOpacity key={l} onPress={() => setLocale(l)} style={[styles.chip, locale === l && styles.chipActive]}>
                  <Text style={[styles.chipText, locale === l && styles.chipTextActive]}>{t(`language.${LANG_KEY[l]}`)}</Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>
          <Button title="Edit profile" onPress={startEdit} />
          <Button title="Log out" variant="ghost" style={{ marginTop: 10 }} onPress={logout} />
          <Button
            title={deleting ? "Deleting..." : "Delete account"}
            variant="danger"
            disabled={deleting}
            style={{ marginTop: 10 }}
            onPress={confirmDeleteAccount}
          />
        </View>
      </ScrollView>
    </SafeAreaView>
  );
}

function Stat({ n, l }) {
  return (
    <View style={styles.statCell}>
      <Text style={styles.statN}>{n}</Text>
      <Text style={styles.statL}>{l}</Text>
    </View>
  );
}
function FieldLabel({ children }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}
function Field({ label, ...props }) {
  return (
    <View style={{ marginBottom: 16 }}>
      <FieldLabel>{label}</FieldLabel>
      <TextInput style={styles.input} placeholderTextColor={colors.slate} {...props} />
    </View>
  );
}
function ChipRow({ options, value, onChange }) {
  return (
    <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 }}>
      {options.map((o) => (
        <TouchableOpacity key={o} style={[styles.chip, value === o && styles.chipActive]} onPress={() => onChange(o)}>
          <Text style={[styles.chipText, value === o && styles.chipTextActive]}>{o}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.chalk },
  header: { backgroundColor: colors.pitch, padding: spacing.lg },
  headerTitle: { color: "#fff", fontWeight: "700", fontSize: 17 },
  hero: { backgroundColor: colors.pitch, paddingTop: 30, paddingBottom: 26, alignItems: "center" },
  avatarWrap: { marginBottom: 12, position: "relative" },
  avatarEditBadge: { position: "absolute", bottom: -2, right: -2, width: 26, height: 26, borderRadius: 13, backgroundColor: colors.turf, borderWidth: 2, borderColor: colors.pitch, alignItems: "center", justifyContent: "center" },
  name: { color: "#fff", fontWeight: "700", fontSize: 21 },
  subline: { color: "#C9D6F5", fontSize: 13, marginTop: 4 },
  scoreboard: { flexDirection: "row", backgroundColor: "rgba(255,255,255,0.07)", borderRadius: 12, marginTop: 18, marginHorizontal: spacing.lg, borderWidth: 1, borderColor: "rgba(255,255,255,0.12)" },
  statCell: { flex: 1, paddingVertical: 12, alignItems: "center" },
  statN: { color: colors.lime, fontWeight: "700", fontSize: 19 },
  statL: { color: "#C9D6F5", fontSize: 9.5, textTransform: "uppercase", marginTop: 2 },
  pad: { padding: spacing.lg },
  card: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.lg, padding: 14, marginBottom: 12 },
  supportCard: { flexDirection: "row", alignItems: "center" },
  cardLabel: { fontSize: 11, fontWeight: "700", color: colors.slate, textTransform: "uppercase", marginBottom: 6 },
  fieldLabel: { fontSize: 11.5, fontWeight: "700", textTransform: "uppercase", color: colors.slate, marginBottom: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: colors.ink },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipActive: { backgroundColor: colors.turf, borderColor: colors.turf },
  chipText: { fontSize: 12.5, fontWeight: "600", color: colors.slate },
  chipTextActive: { color: "#fff" },
});
