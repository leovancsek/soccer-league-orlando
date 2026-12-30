import { Linking } from "react-native";
import { notify } from "../components/Shared";

// Support line: opens WhatsApp with a prefilled message.
export const SUPPORT_WHATSAPP = "14074590279";

export function openWhatsAppSupport(t, name) {
  const text = encodeURIComponent(t("profile.supportMessage", name || ""));
  Linking.openURL(`https://wa.me/${SUPPORT_WHATSAPP}?text=${text}`).catch(() =>
    notify(t("profile.supportUnavailable"), "+1 (407) 459-0279"));
}
