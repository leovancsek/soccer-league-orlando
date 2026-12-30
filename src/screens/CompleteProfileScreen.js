import React, { useState } from "react";
import { View, Text, TextInput, ScrollView, TouchableOpacity, StyleSheet, ActivityIndicator, KeyboardAvoidingView, Platform } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useAuth } from "../context/AuthContext";
import { useLocale } from "../i18n/LocaleContext";
import { takeAndUploadHeadshot } from "../lib/avatar";
import { colors, spacing, radius } from "../theme/theme";
import { Avatar, Button, notify, confirmAction } from "../components/Shared";

// Shown instead of the app until the profile has a name, a phone number and
// a headshot (email always exists — it's the login). Applies to new sign-ups
// and to existing accounts created before these were required, so admins
// can identify and contact every player.
export function profileIsComplete(profile) {
  if (!profile) return true; // still loading — don't flash the gate
  const digits = (profile.phone || "").replace(/[^0-9]/g, "");
  return !!(profile.name && profile.name.trim()) && digits.length >= 10 && !!profile.avatar_url;
}

export default function CompleteProfileScreen() {
  const { session, profile, updateProfile, logout, deleteAccount } = useAuth();
  const { t } = useLocale();
  const [name, setName] = useState(profile?.name || "");
  const [phone, setPhone] = useState(profile?.phone || "");
  const [uploading, setUploading] = useState(false);
  const [saving, setSaving] = useState(false);

  const hasPhoto = !!profile?.avatar_url;
  const phoneOk = phone.replace(/[^0-9]/g, "").length >= 10;
  const nameOk = name.trim().length > 1;

  const takePhoto = async () => {
    setUploading(true);
    const r = await takeAndUploadHeadshot(session.user.id, updateProfile);
    setUploading(false);
    if (r.permissionDenied) notify(t("profile.cameraPermissionTitle"), t("profile.cameraPermissionBody"));
    else if (r.error) notify(t("profile.couldntUpdatePhoto"), r.error);
  };

  const save = async () => {
    if (!nameOk || !phoneOk || !hasPhoto) {
      notify(t("completeProfile.missingTitle"), t("completeProfile.missingBody"));
      return;
    }
    setSaving(true);
    const { error } = await updateProfile({ name: name.trim(), phone: phone.trim() });
    setSaving(false);
    if (error) notify(t("completeProfile.saveFailed"), error);
    // On success the profile now passes profileIsComplete and the app opens.
  };

  // Account deletion must stay reachable even for someone who won't finish
  // their profile (App Store requirement).
  const removeAccount = async () => {
    if (!(await confirmAction(t("completeProfile.deleteTitle"), t("completeProfile.deleteBody"), t("completeProfile.deleteConfirm"), t("common.cancel"), true))) return;
    const { error } = await deleteAccount();
    if (error) notify(t("completeProfile.saveFailed"), error);
  };

  return (
    <SafeAreaView style={styles.container}>
      <KeyboardAvoidingView style={{ flex: 1 }} behavior={Platform.OS === "ios" ? "padding" : undefined}>
        <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
          <Text style={styles.title}>{t("completeProfile.title")}</Text>
          <Text style={styles.sub}>{t("completeProfile.subtitle")}</Text>

          <TouchableOpacity style={styles.photoWrap} onPress={takePhoto} disabled={uploading}>
            {uploading ? (
              <View style={styles.photoPlaceholder}><ActivityIndicator color={colors.lime} /></View>
            ) : hasPhoto ? (
              <Avatar name={name} uri={profile.avatar_url} size={110} />
            ) : (
              <View style={styles.photoPlaceholder}><Text style={{ fontSize: 34 }}>📷</Text></View>
            )}
            <Text style={styles.photoText}>{hasPhoto ? t("completeProfile.retakePhoto") : t("completeProfile.takePhoto")}</Text>
          </TouchableOpacity>

          <Text style={styles.label}>{t("completeProfile.name")} *</Text>
          <TextInput style={styles.input} value={name} onChangeText={setName} placeholderTextColor={colors.slate} />

          <Text style={styles.label}>{t("completeProfile.phone")} *</Text>
          <TextInput style={styles.input} value={phone} onChangeText={setPhone} keyboardType="phone-pad"
            placeholder="(407) 555-0123" placeholderTextColor={colors.slate} />

          <Text style={styles.label}>{t("completeProfile.email")}</Text>
          <Text style={[styles.input, { color: colors.slate }]}>{session?.user?.email}</Text>

          <View style={styles.checklist}>
            <Check ok={hasPhoto} text={t("completeProfile.checkPhoto")} />
            <Check ok={nameOk} text={t("completeProfile.checkName")} />
            <Check ok={phoneOk} text={t("completeProfile.checkPhone")} />
          </View>

          <Button title={saving ? t("common.saving") : t("completeProfile.continue")} onPress={save} disabled={saving} style={{ marginTop: 18 }} />

          <View style={styles.footer}>
            <TouchableOpacity onPress={logout}><Text style={styles.footerLink}>{t("completeProfile.signOut")}</Text></TouchableOpacity>
            <TouchableOpacity onPress={removeAccount}><Text style={[styles.footerLink, { color: colors.warn }]}>{t("completeProfile.deleteAccount")}</Text></TouchableOpacity>
          </View>
        </ScrollView>
      </KeyboardAvoidingView>
    </SafeAreaView>
  );
}

function Check({ ok, text }) {
  return <Text style={{ color: ok ? colors.lime : colors.slate, marginTop: 4 }}>{ok ? "✓" : "○"}  {text}</Text>;
}

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: colors.chalk },
  title: { color: colors.ink, fontSize: 22, fontWeight: "700", marginTop: 10 },
  sub: { color: colors.slate, fontSize: 14, marginTop: 6, lineHeight: 20 },
  photoWrap: { alignItems: "center", marginVertical: 22 },
  photoPlaceholder: { width: 110, height: 110, borderRadius: 55, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, alignItems: "center", justifyContent: "center" },
  photoText: { color: colors.lime, fontWeight: "700", marginTop: 10 },
  label: { color: colors.slate, fontSize: 12.5, fontWeight: "600", marginTop: 14, marginBottom: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: 12, color: colors.ink, fontSize: 15 },
  checklist: { marginTop: 18 },
  footer: { flexDirection: "row", justifyContent: "space-between", marginTop: 24, marginBottom: 20 },
  footerLink: { color: colors.slate, fontWeight: "600" },
});
