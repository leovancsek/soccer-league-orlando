import * as ImagePicker from "expo-image-picker";
import { supabase } from "./supabase";

// Profile photos must be an actual headshot — taken live with the front
// (selfie) camera, never picked from the library — so every player's
// photo is a real, current, centered face shot admins can match at the
// field. The square crop makes the user center their face.
//
// Returns { ok: true } on success, { cancelled: true } if the user backed
// out, { permissionDenied: true } without camera access, or { error }.
export async function takeAndUploadHeadshot(userId, updateProfile) {
  const perm = await ImagePicker.requestCameraPermissionsAsync();
  if (!perm.granted) return { permissionDenied: true };

  const result = await ImagePicker.launchCameraAsync({
    mediaTypes: ["images"],
    cameraType: ImagePicker.CameraType.front,
    quality: 0.7,
    allowsEditing: true,
    aspect: [1, 1],
  });
  if (result.canceled || !result.assets?.[0]) return { cancelled: true };

  try {
    const response = await fetch(result.assets[0].uri);
    const arrayBuffer = await response.arrayBuffer();
    const path = `${userId}/avatar.jpg`;

    const { error: uploadError } = await supabase.storage
      .from("avatars")
      .upload(path, arrayBuffer, { contentType: "image/jpeg", upsert: true });
    if (uploadError) throw uploadError;

    const { data } = supabase.storage.from("avatars").getPublicUrl(path);
    // Cache-bust so the new photo shows immediately instead of a stale CDN copy.
    const avatar_url = `${data.publicUrl}?t=${Date.now()}`;

    const { error: saveError } = await updateProfile({ avatar_url });
    if (saveError) throw new Error(saveError);
    return { ok: true };
  } catch (err) {
    return { error: err.message || String(err) };
  }
}
