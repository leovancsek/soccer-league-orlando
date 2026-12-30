import React, { useState } from "react";
import { View, Text, TextInput, ScrollView, TouchableOpacity, Image, StyleSheet, Alert, Platform, Switch, Modal, FlatList, ActivityIndicator } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import * as ImagePicker from "expo-image-picker";
import DateTimePicker from "@react-native-community/datetimepicker";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { supabase } from "../lib/supabase";
import { colors, spacing, radius } from "../theme/theme";
import { Button, notify } from "../components/Shared";
import { useLocale } from "../i18n/LocaleContext";
import { VENUES } from "../data/seedData";

const CUSTOM_VENUE = "__custom__";
const CUSTOM_FORMAT = "__custom__";

const FORMATS = ["5v5", "7v7", "9v9", "11v11"];
const FIELD_NUMBERS = Array.from({ length: 20 }, (_, i) => String(i + 1));

// A simple bottom-sheet-style dropdown — used for Format and Field Number,
// both of which need more options than a row of chip buttons can hold.
function DropdownModal({ visible, title, options, onSelect, onClose }) {
  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <TouchableOpacity style={modalStyles.backdrop} activeOpacity={1} onPress={onClose}>
        <View style={modalStyles.sheet} onStartShouldSetResponder={() => true}>
          <Text style={modalStyles.title}>{title}</Text>
          <FlatList
            data={options}
            keyExtractor={(o) => o.value}
            style={{ maxHeight: 380 }}
            renderItem={({ item }) => (
              <TouchableOpacity style={modalStyles.row} onPress={() => onSelect(item.value)}>
                <Text style={modalStyles.rowText}>{item.label}</Text>
              </TouchableOpacity>
            )}
          />
        </View>
      </TouchableOpacity>
    </Modal>
  );
}
// Skill level is temporarily hidden from this form — kept in state/save
// payload (defaulted) so nothing downstream that reads game.level breaks.
const LEVELS = ["Beginner friendly", "Intermediate", "Advanced", "All levels"];

const WEEKDAY_ABBR = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const MONTH_ABBR = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

// Formats a Date as "Wed, Sep 3" — the exact shape the rest of the app
// expects in game.date (GamesScreen's day filter reads the first 3
// letters), independent of the device's locale/language setting.
function formatGameDate(d) {
  return `${WEEKDAY_ABBR[d.getDay()]}, ${MONTH_ABBR[d.getMonth()]} ${d.getDate()}`;
}

// Existing games only store a "Weekday, Mon DD" string with no year, so
// this is a best-effort parse (assumes the current year) — good enough to
// pre-fill the picker when editing; if it fails we just default to today.
// Prefer the game's real timestamp: the "Sun, Jan 4" label has no year, and
// assuming the current year moved January games into the past when an admin
// edited them in December (that's what hid game #12).
function parseExistingDate(dateStr, startsAt) {
  if (startsAt) {
    const d = new Date(startsAt);
    if (!isNaN(d.getTime())) return d;
  }
  if (!dateStr) return new Date();
  const now = new Date();
  const parsed = new Date(`${dateStr.split(",")[1]?.trim()}, ${now.getFullYear()}`);
  if (isNaN(parsed.getTime())) return now;
  // No year in the label: a date more than ~2 months back means next year.
  if (now - parsed > 60 * 24 * 3600 * 1000) parsed.setFullYear(parsed.getFullYear() + 1);
  return parsed;
}

// Formats a Date's time as "7:00 PM" — independent of device locale, since
// this exact string is what gets stored and displayed everywhere else.
function formatGameTime(d) {
  let hours = d.getHours();
  const minutes = d.getMinutes();
  const suffix = hours >= 12 ? "PM" : "AM";
  hours = hours % 12 || 12;
  return `${hours}:${String(minutes).padStart(2, "0")} ${suffix}`;
}

// Existing games store a time string like "19:00" (legacy) or "7:00 PM" —
// best-effort parse to pre-fill the picker; default to 7:00 PM if it fails.
function parseExistingTime(timeStr) {
  const fallback = new Date();
  fallback.setHours(19, 0, 0, 0);
  if (!timeStr) return fallback;
  const ampmMatch = timeStr.trim().match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i);
  if (ampmMatch) {
    let h = parseInt(ampmMatch[1], 10);
    const m = parseInt(ampmMatch[2], 10);
    if (/pm/i.test(ampmMatch[3]) && h !== 12) h += 12;
    if (/am/i.test(ampmMatch[3]) && h === 12) h = 0;
    const d = new Date();
    d.setHours(h, m, 0, 0);
    return d;
  }
  const h24Match = timeStr.trim().match(/^(\d{1,2}):(\d{2})$/);
  if (h24Match) {
    const d = new Date();
    d.setHours(parseInt(h24Match[1], 10), parseInt(h24Match[2], 10), 0, 0);
    return d;
  }
  return fallback;
}

// --- Web-only date/time inputs ---------------------------------------------
// @react-native-community/datetimepicker renders nothing on web, so the admin
// portal uses the browser's native <input type="date|time"> instead.
const pad2 = (n) => String(n).padStart(2, "0");
const toDateInput = (d) => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;
const toTimeInput = (d) => `${pad2(d.getHours())}:${pad2(d.getMinutes())}`;
function fromDateInput(v) {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v || "");
  return m ? new Date(+m[1], +m[2] - 1, +m[3], 12, 0, 0) : null;
}
function fromTimeInput(v) {
  const m = /^(\d{2}):(\d{2})/.exec(v || "");
  if (!m) return null;
  const d = new Date();
  d.setHours(+m[1], +m[2], 0, 0);
  return d;
}
function WebInput({ type, value, onChange }) {
  return React.createElement("input", {
    type,
    value,
    onChange: (e) => onChange(e.target.value),
    style: { flex: 1, padding: 10, fontSize: 14, borderRadius: 10, border: `1px solid ${colors.line}`, color: colors.ink, background: "#fff" },
  });
}

export default function GameFormScreen({ route, navigation }) {
  const { t } = useLocale();
  const { gameId } = route.params || {};
  const { games, saveGame } = useApp();
  const { session } = useAuth();
  const existing = gameId ? games.find((g) => g.id === gameId) : null;

  const [image, setImage] = useState(existing?.image || null);
  const [uploadingImage, setUploadingImage] = useState(false);
  const [listingType, setListingType] = useState(existing?.listingType || "casual");
  const [title, setTitle] = useState(existing?.title || "");
  const [format, setFormat] = useState(existing?.format || "5v5");
  const [isCustomFormat, setIsCustomFormat] = useState(!!existing?.format && !FORMATS.includes(existing.format));
  const [showFormatPicker, setShowFormatPicker] = useState(false);
  const [showFieldNumberPicker, setShowFieldNumberPicker] = useState(false);
  const [venue, setVenue] = useState(existing?.venue || "");
  const [address, setAddress] = useState(existing?.address || "");
  const existingKnownVenue = VENUES.find((v) => v.name === existing?.venue) || null;
  const [knownVenue, setKnownVenue] = useState(existingKnownVenue);
  const [fieldNumber, setFieldNumber] = useState(existing?.fieldNumber || "");
  const [dateObj, setDateObj] = useState(parseExistingDate(existing?.date, existing?.startsAt));
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [timeObj, setTimeObj] = useState(existing?.startsAt && !isNaN(new Date(existing.startsAt)) ? new Date(existing.startsAt) : parseExistingTime(existing?.time));
  const [showTimePicker, setShowTimePicker] = useState(false);
  const [price, setPrice] = useState(existing?.price || "");
  const [slots, setSlots] = useState(String(existing?.spotsTotal || 10));
  const [reservableSlots, setReservableSlots] = useState(
    existing?.reservableSlots != null ? String(existing.reservableSlots) : ""
  );
  const [level, setLevel] = useState(existing?.level || "Intermediate");
  const [hasReferee, setHasReferee] = useState(!!existing?.hasReferee);
  const [hasCamera, setHasCamera] = useState(!!existing?.hasCamera);
  const [hasJerseys, setHasJerseys] = useState(!!existing?.hasJerseys);
  const [hasVests, setHasVests] = useState(!!existing?.hasVests);

  const [leagueFee, setLeagueFee] = useState(existing?.pricing?.leagueFee || "");
  const [subFee, setSubFee] = useState(existing?.pricing?.subFee || "");

  // Dropdown instead of a multi-button Alert: Alert buttons are a no-op on
  // react-native-web, which left the venue unpickable in the admin portal.
  const [showVenuePicker, setShowVenuePicker] = useState(false);
  const NEW_VENUE = "__new_venue__";
  const pickVenue = () => setShowVenuePicker(true);
  const onSelectVenue = (value) => {
    setShowVenuePicker(false);
    const v = VENUES.find((x) => x.name === value);
    if (v) {
      setKnownVenue(v);
      setVenue(v.name);
      setAddress(v.address);
      setFieldNumber("1");
    } else {
      setKnownVenue(null);
      setVenue("");
      setAddress("");
      setFieldNumber("");
    }
  };

  const onSelectFormat = (value) => {
    setShowFormatPicker(false);
    if (value === CUSTOM_FORMAT) {
      setIsCustomFormat(true);
      setFormat("");
    } else {
      setIsCustomFormat(false);
      setFormat(value);
    }
  };

  const onSelectFieldNumber = (value) => {
    setShowFieldNumberPicker(false);
    setFieldNumber(value);
  };

  const pickImage = async () => {
    const perm = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!perm.granted) {
      notify(t("gameForm.permissionNeededTitle"), t("gameForm.permissionNeededBody"));
      return;
    }
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
      base64: false,
    });
    if (result.canceled || !result.assets?.[0]) return;

    // Uploads to Supabase Storage instead of keeping the picker's local
    // file:// URI — that URI only resolves on the device that picked it,
    // which is why other users never saw the photo on games created
    // elsewhere.
    setUploadingImage(true);
    try {
      const uri = result.assets[0].uri;
      const response = await fetch(uri);
      const arrayBuffer = await response.arrayBuffer();
      const path = `${session.user.id}/${Date.now()}.jpg`;

      const { error: uploadError } = await supabase.storage
        .from("game-images")
        .upload(path, arrayBuffer, { contentType: "image/jpeg", upsert: true });
      if (uploadError) throw uploadError;

      const { data } = supabase.storage.from("game-images").getPublicUrl(path);
      setImage(data.publicUrl);
    } catch (err) {
      notify(t("gameForm.couldntUploadPhotoTitle"), err.message);
    } finally {
      setUploadingImage(false);
    }
  };

  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    if (!title.trim() || !venue.trim()) {
      notify(t("gameForm.missingInfoTitle"), t("gameForm.missingInfoBody"));
      return;
    }
    const date = formatGameDate(dateObj);
    const dayShort = date.slice(0, 3).toUpperCase();
    const time = formatGameTime(timeObj);
    const startsAt = new Date(
      dateObj.getFullYear(), dateObj.getMonth(), dateObj.getDate(),
      timeObj.getHours(), timeObj.getMinutes()
    ).toISOString();
    // Casual games no longer have a separate drop-in price field — it was
    // just duplicating the "display price" field above, so dropInFee is
    // derived straight from that instead of a second input.
    const pricing = listingType === "league"
      ? { ...(existing?.pricing || {}), leagueFee: leagueFee || "$0", subFee: subFee || "$0" }
      : { ...(existing?.pricing || {}), dropInFee: price.trim() || "$0" };

    const spotsTotal = Math.max(1, parseInt(slots) || 10, existing?.spotsFilled || 0);
    // Defaults to the full total (no separate cap) when left blank, but can
    // never exceed it or dip below however many are already booked.
    const parsedReservable = parseInt(reservableSlots);
    const reservableSlotsFinal = Math.min(
      spotsTotal,
      Math.max(existing?.spotsFilled || 0, isNaN(parsedReservable) ? spotsTotal : parsedReservable)
    );

    setSaving(true);
    const result = await saveGame(gameId, {
      title: title.trim(), format, venue: venue.trim(), address: address.trim(),
      fieldNumber: fieldNumber.trim(),
      date, time, startsAt, price: price.trim() || "$0",
      spotsTotal, reservableSlots: reservableSlotsFinal,
      level, listingType, pricing, image,
      hasReferee, hasCamera, hasJerseys, hasVests,
    });
    setSaving(false);
    if (result?.error) {
      notify(t("gameForm.missingInfoTitle"), result.error);
      return;
    }
    navigation.goBack();
  };

  const onDateChange = (event, selected) => {
    setShowDatePicker(Platform.OS === "ios");
    if (selected) setDateObj(selected);
  };

  const onTimeChange = (event, selected) => {
    setShowTimePicker(Platform.OS === "ios");
    if (selected) setTimeObj(selected);
  };

  return (
    <SafeAreaView style={styles.container}>
      <View style={styles.header}>
        <Text style={styles.title}>{existing ? t("gameForm.editListing") : t("gameForm.newListing")}</Text>
      </View>
      <ScrollView contentContainerStyle={{ padding: spacing.lg }}>
        <FieldLabel>{t("gameForm.fieldPhoto")}</FieldLabel>
        <TouchableOpacity style={styles.photoBox} onPress={pickImage} disabled={uploadingImage}>
          {uploadingImage ? (
            <ActivityIndicator color={colors.slate} />
          ) : image ? (
            <Image source={{ uri: image }} style={styles.photoPreview} />
          ) : (
            <View style={{ alignItems: "center" }}>
              <Text style={{ fontSize: 26 }}>📷</Text>
              <Text style={{ color: colors.slate, fontWeight: "600", fontSize: 12, marginTop: 4 }}>{t("gameForm.tapToUpload")}</Text>
            </View>
          )}
        </TouchableOpacity>

        <FieldLabel>{t("gameForm.listingType")}</FieldLabel>
        <View style={styles.typeToggle}>
          <TouchableOpacity style={[styles.typeBtn, listingType === "casual" && styles.typeBtnActive]} onPress={() => setListingType("casual")}>
            <Text style={[styles.typeBtnText, listingType === "casual" && styles.typeBtnTextActive]}>{t("gameForm.casualGame")}</Text>
          </TouchableOpacity>
          <TouchableOpacity style={[styles.typeBtn, listingType === "league" && styles.typeBtnActive]} onPress={() => setListingType("league")}>
            <Text style={[styles.typeBtnText, listingType === "league" && styles.typeBtnTextActive]}>{t("gameForm.league")}</Text>
          </TouchableOpacity>
        </View>

        <Field label={t("gameForm.titleLabel")} value={title} onChangeText={setTitle} placeholder={t("gameForm.titlePlaceholder")} />

        <FieldLabel>{t("gameForm.format")}</FieldLabel>
        <TouchableOpacity style={styles.input} onPress={() => setShowFormatPicker(true)}>
          <Text style={{ color: colors.ink, fontSize: 14 }}>
            {isCustomFormat ? (format || t("gameForm.customFormatOption")) : format}
          </Text>
        </TouchableOpacity>
        {isCustomFormat && (
          <View style={{ marginTop: 10 }}>
            <TextInput
              style={styles.input}
              placeholderTextColor={colors.slate}
              value={format}
              onChangeText={setFormat}
              placeholder={t("gameForm.customFormatPlaceholder")}
            />
          </View>
        )}
        <View style={{ height: 16 }} />

        <FieldLabel>{t("gameForm.venueName")}</FieldLabel>
        <TouchableOpacity style={styles.input} onPress={pickVenue}>
          <Text style={{ color: venue ? colors.ink : colors.slate, fontSize: 14 }}>{venue || t("gameForm.venuePlaceholder")}</Text>
        </TouchableOpacity>
        <View style={{ height: 16 }} />
        <Field
          label={t("gameForm.address")}
          value={address}
          onChangeText={setAddress}
          placeholder={t("gameForm.addressPlaceholder")}
          editable={!knownVenue}
          style={knownVenue ? { opacity: 0.7 } : undefined}
        />

        <FieldLabel>{t("gameForm.fieldNumber")}</FieldLabel>
        <View style={{ marginBottom: 16 }}>
          <TouchableOpacity style={styles.input} onPress={() => setShowFieldNumberPicker(true)}>
            <Text style={{ color: fieldNumber ? colors.ink : colors.slate, fontSize: 14 }}>
              {fieldNumber || t("gameForm.fieldNumberPlaceholder")}
            </Text>
          </TouchableOpacity>
        </View>

        <View style={{ flexDirection: "row", gap: 10 }}>
          <View style={{ flex: 1, marginBottom: 16 }}>
            <FieldLabel>{t("gameForm.date")}</FieldLabel>
            <TouchableOpacity style={styles.input} onPress={() => setShowDatePicker(true)}>
              <Text style={{ color: colors.ink, fontSize: 14 }}>{formatGameDate(dateObj)}</Text>
            </TouchableOpacity>
          </View>
          <View style={{ flex: 1, marginBottom: 16 }}>
            <FieldLabel>{t("gameForm.time")}</FieldLabel>
            <TouchableOpacity style={styles.input} onPress={() => setShowTimePicker(true)}>
              <Text style={{ color: colors.ink, fontSize: 14 }}>{formatGameTime(timeObj)}</Text>
            </TouchableOpacity>
          </View>
        </View>
        {Platform.OS === "web" && (
          <View style={{ flexDirection: "row", gap: 10, marginTop: -8, marginBottom: 16 }}>
            <WebInput type="date" value={toDateInput(dateObj)} onChange={(v) => { const d = fromDateInput(v); if (d) setDateObj(d); }} />
            <WebInput type="time" value={toTimeInput(timeObj)} onChange={(v) => { const d = fromTimeInput(v); if (d) setTimeObj(d); }} />
          </View>
        )}
        {showDatePicker && Platform.OS !== "web" && (
          <View style={Platform.OS === "ios" ? styles.pickerWrap : undefined}>
            <DateTimePicker
              value={dateObj}
              mode="date"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              themeVariant="light"
              onChange={onDateChange}
            />
          </View>
        )}
        {showDatePicker && Platform.OS === "ios" && (
          <Button title={t("common.done")} variant="outline" style={{ marginBottom: 16 }} onPress={() => setShowDatePicker(false)} />
        )}
        {showTimePicker && Platform.OS !== "web" && (
          <View style={Platform.OS === "ios" ? styles.pickerWrap : undefined}>
            <DateTimePicker
              value={timeObj}
              mode="time"
              display={Platform.OS === "ios" ? "spinner" : "default"}
              themeVariant="light"
              onChange={onTimeChange}
            />
          </View>
        )}
        {showTimePicker && Platform.OS === "ios" && (
          <Button title={t("common.done")} variant="outline" style={{ marginBottom: 16 }} onPress={() => setShowTimePicker(false)} />
        )}
        <DropdownModal
          visible={showFormatPicker}
          title={t("gameForm.format")}
          options={[...FORMATS.map((f) => ({ value: f, label: f })), { value: CUSTOM_FORMAT, label: t("gameForm.customFormatOption") }]}
          onSelect={onSelectFormat}
          onClose={() => setShowFormatPicker(false)}
        />
        <DropdownModal
          visible={showVenuePicker}
          title={t("gameForm.venueName")}
          options={[...VENUES.map((v) => ({ value: v.name, label: v.name })), { value: NEW_VENUE, label: t("gameForm.addNewLocation") }]}
          onSelect={onSelectVenue}
          onClose={() => setShowVenuePicker(false)}
        />
        <DropdownModal
          visible={showFieldNumberPicker}
          title={t("gameForm.fieldNumber")}
          options={FIELD_NUMBERS.map((n) => ({ value: n, label: n }))}
          onSelect={onSelectFieldNumber}
          onClose={() => setShowFieldNumberPicker(false)}
        />
        <View style={{ flexDirection: "row", gap: 10 }}>
          <Field label={t("gameForm.displayPrice")} value={price} onChangeText={setPrice} placeholder={t("gameForm.pricePlaceholder")} style={{ flex: 1 }} />
          <Field label={t("gameForm.totalSlots")} value={slots} onChangeText={setSlots} keyboardType="number-pad" style={{ flex: 1 }} />
        </View>
        <Field
          label={t("gameForm.reservableSlots")}
          value={reservableSlots}
          onChangeText={setReservableSlots}
          keyboardType="number-pad"
          placeholder={t("gameForm.reservableSlotsPlaceholder")}
        />
        <Text style={styles.helperText}>{t("gameForm.reservableSlotsHelp")}</Text>

        <FieldLabel>{t("gameForm.skillLevel")}</FieldLabel>
        <View style={styles.typeToggle}>
          {LEVELS.map((l) => (
            <TouchableOpacity key={l} style={[styles.typeBtn, level === l && styles.typeBtnActive]} onPress={() => setLevel(l)}>
              <Text style={[styles.typeBtnText, level === l && styles.typeBtnTextActive]}>{l}</Text>
            </TouchableOpacity>
          ))}
        </View>

        {listingType === "league" && (
          <View style={styles.pricingCard}>
            <FieldLabel>{t("gameForm.playerCostsLeague")}</FieldLabel>
            <Field label={t("gameForm.leagueFeeLabel")} value={leagueFee} onChangeText={setLeagueFee} placeholder={t("gameForm.leagueFeePlaceholder")} />
            <Field label={t("gameForm.subFeeLabel")} value={subFee} onChangeText={setSubFee} placeholder={t("gameForm.subFeePlaceholder")} />
          </View>
        )}

        <View style={styles.pricingCard}>
          <FieldLabel>{t("gameForm.extrasTitle")}</FieldLabel>
          <View style={styles.extraRow}>
            <Text style={styles.extraLabel}>🧑‍⚖️ {t("gameForm.refereeLabel")}</Text>
            <Switch value={hasReferee} onValueChange={setHasReferee} trackColor={{ true: colors.turf }} />
          </View>
          <View style={[styles.extraRow, { borderTopWidth: 1, borderColor: colors.line, marginTop: 10, paddingTop: 10 }]}>
            <Text style={styles.extraLabel}>🎥 {t("gameForm.cameraLabel")}</Text>
            <Switch value={hasCamera} onValueChange={setHasCamera} trackColor={{ true: colors.turf }} />
          </View>
          <View style={[styles.extraRow, { borderTopWidth: 1, borderColor: colors.line, marginTop: 10, paddingTop: 10 }]}>
            <Text style={styles.extraLabel}>👕 {t("gameForm.jerseysLabel")}</Text>
            <Switch value={hasJerseys} onValueChange={setHasJerseys} trackColor={{ true: colors.turf }} />
          </View>
          <View style={[styles.extraRow, { borderTopWidth: 1, borderColor: colors.line, marginTop: 10, paddingTop: 10 }]}>
            <Text style={styles.extraLabel}>🦺 {t("gameForm.vestsLabel")}</Text>
            <Switch value={hasVests} onValueChange={setHasVests} trackColor={{ true: colors.turf }} />
          </View>
        </View>

        <Button
          title={saving ? t("common.saving") : existing ? t("gameForm.saveChanges") : t("gameForm.publishListing")}
          onPress={handleSave}
          disabled={saving || uploadingImage}
          style={{ marginTop: 8 }}
        />
        <Button title={t("common.cancel")} variant="ghost" style={{ marginTop: 10 }} onPress={() => navigation.goBack()} />
      </ScrollView>
    </SafeAreaView>
  );
}

function FieldLabel({ children }) {
  return <Text style={styles.fieldLabel}>{children}</Text>;
}
function Field({ label, style, ...props }) {
  return (
    <View style={[{ marginBottom: 16 }, style]}>
      <FieldLabel>{label}</FieldLabel>
      <TextInput style={styles.input} placeholderTextColor={colors.slate} {...props} />
    </View>
  );
}

const modalStyles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: "rgba(0,0,0,0.5)", justifyContent: "flex-end" },
  sheet: { backgroundColor: colors.card, borderTopLeftRadius: 20, borderTopRightRadius: 20, paddingTop: 16, paddingBottom: 30 },
  title: { fontSize: 15, fontWeight: "700", color: colors.ink, textAlign: "center", marginBottom: 8 },
  row: { paddingVertical: 14, paddingHorizontal: spacing.lg, borderTopWidth: 1, borderColor: colors.line },
  rowText: { fontSize: 15, color: colors.ink, textAlign: "center" },
});

const styles = StyleSheet.create({
  // iOS's spinner picker renders dark text; forced themeVariant="light" on
  // the picker needs a light background behind it (the screen itself is
  // dark navy), otherwise the dates are nearly unreadable.
  pickerWrap: { backgroundColor: "#fff", borderRadius: 14, marginBottom: 10, overflow: "hidden" },
  container: { flex: 1, backgroundColor: colors.chalk },
  header: { backgroundColor: colors.pitch, padding: spacing.lg },
  title: { color: "#fff", fontWeight: "700", fontSize: 17 },
  fieldLabel: { fontSize: 11.5, fontWeight: "700", textTransform: "uppercase", color: colors.slate, marginBottom: 6 },
  input: { backgroundColor: colors.card, borderWidth: 1.5, borderColor: colors.line, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 12, fontSize: 14, color: colors.ink },
  photoBox: { height: 150, borderRadius: 14, borderWidth: 2, borderColor: colors.line, borderStyle: "dashed", backgroundColor: colors.card, alignItems: "center", justifyContent: "center", marginBottom: 16, overflow: "hidden" },
  photoPreview: { width: "100%", height: "100%" },
  typeToggle: { flexDirection: "row", flexWrap: "wrap", gap: 8, marginBottom: 16 },
  typeBtn: { flex: 1, minWidth: 90, paddingVertical: 10, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card, alignItems: "center" },
  levelBtn: { paddingVertical: 8, paddingHorizontal: 10, borderRadius: 10, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  typeBtnActive: { backgroundColor: colors.turf, borderColor: colors.turf },
  typeBtnText: { fontSize: 13, fontWeight: "700", color: colors.slate },
  typeBtnTextActive: { color: "#fff" },
  pricingCard: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderRadius: 14, padding: 14, marginBottom: 16 },
  extraRow: { flexDirection: "row", alignItems: "center", justifyContent: "space-between" },
  extraLabel: { fontSize: 14, fontWeight: "600", color: colors.ink },
  helperText: { fontSize: 11.5, color: colors.slate, marginTop: -10, marginBottom: 16, lineHeight: 16 },
});
