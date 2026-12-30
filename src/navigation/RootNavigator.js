import React from "react";
import { View, Text, ActivityIndicator, TouchableOpacity, Platform } from "react-native";
import { NavigationContainer } from "@react-navigation/native";
import { createBottomTabNavigator } from "@react-navigation/bottom-tabs";
import { createNativeStackNavigator } from "@react-navigation/native-stack";
import * as Linking from "expo-linking";

import GamesScreen from "../screens/GamesScreen";
import GameDetailScreen from "../screens/GameDetailScreen";
import BookingsScreen from "../screens/BookingsScreen";
import MessagesScreen from "../screens/MessagesScreen";
import ChatScreen from "../screens/ChatScreen";
import AdminScreen from "../screens/AdminScreen";
import GameFormScreen from "../screens/GameFormScreen";
import SignWaiverScreen from "../screens/SignWaiverScreen";
import ProfileScreen from "../screens/ProfileScreen";
import AuditLogScreen from "../screens/AuditLogScreen";
import CompleteProfileScreen, { profileIsComplete } from "../screens/CompleteProfileScreen";
import { openWhatsAppSupport } from "../lib/support";
import LoginScreen from "../screens/auth/LoginScreen";
import RegisterScreen from "../screens/auth/RegisterScreen";
import ForgotPasswordScreen from "../screens/auth/ForgotPasswordScreen";
import ResetPasswordScreen from "../screens/auth/ResetPasswordScreen";
import { useApp } from "../context/AppContext";
import { useAuth } from "../context/AuthContext";
import { useLocale } from "../i18n/LocaleContext";
import { colors } from "../theme/theme";

const Tab = createBottomTabNavigator();
const GamesStack = createNativeStackNavigator();
const MessagesStack = createNativeStackNavigator();
const AdminStack = createNativeStackNavigator();
const AuthStack = createNativeStackNavigator();

function GamesStackScreen() {
  return (
    <GamesStack.Navigator screenOptions={{ headerShown: false }}>
      <GamesStack.Screen name="GamesList" component={GamesScreen} />
      <GamesStack.Screen name="GameDetail" component={GameDetailScreen} />
      <GamesStack.Screen name="SignWaiver" component={SignWaiverScreen} />
    </GamesStack.Navigator>
  );
}
function MessagesStackScreen() {
  return (
    <MessagesStack.Navigator screenOptions={{ headerShown: false }}>
      <MessagesStack.Screen name="MessagesList" component={MessagesScreen} />
      <MessagesStack.Screen name="Chat" component={ChatScreen} />
    </MessagesStack.Navigator>
  );
}
function AdminStackScreen() {
  return (
    <AdminStack.Navigator screenOptions={{ headerShown: false }}>
      <AdminStack.Screen name="AdminHome" component={AdminScreen} />
      <AdminStack.Screen name="GameForm" component={GameFormScreen} />
      <AdminStack.Screen name="AuditLog" component={AuditLogScreen} />
    </AdminStack.Navigator>
  );
}

const ICONS = { Games: "⚽", Bookings: "📅", Messages: "💬", Admin: "🛡️", Support: "🛟", Profile: "👤" };
const TAB_KEYS = { Games: "games", Bookings: "bookings", Messages: "messages", Admin: "admin", Support: "support", Profile: "profile" };

// The Support tab never shows a screen — tapping it opens WhatsApp.
function SupportPlaceholder() {
  return <View style={{ flex: 1, backgroundColor: colors.chalk }} />;
}

function UpdateBanner() {
  const { updateInfo } = useApp();
  const { t } = useLocale();
  if (!updateInfo) return null;
  return (
    <TouchableOpacity
      onPress={() => Linking.openURL(updateInfo.storeUrl)}
      style={{ backgroundColor: colors.lime, paddingVertical: 8, paddingHorizontal: 16, flexDirection: "row", justifyContent: "center", alignItems: "center" }}
    >
      <Text style={{ color: colors.pitch, fontWeight: "700", fontSize: 13 }}>
        {t("updateBanner.message", updateInfo.latestVersion)}
      </Text>
    </TouchableOpacity>
  );
}

function ForceUpdateScreen({ updateInfo }) {
  const { t } = useLocale();
  return (
    <View style={{ flex: 1, backgroundColor: colors.pitch, justifyContent: "center", alignItems: "center", padding: 24 }}>
      <Text style={{ fontSize: 40, marginBottom: 16 }}>⚽</Text>
      <Text style={{ color: "#fff", fontWeight: "700", fontSize: 18, textAlign: "center", marginBottom: 8 }}>
        {t("updateBanner.requiredTitle")}
      </Text>
      <Text style={{ color: colors.slate, fontSize: 14, textAlign: "center", marginBottom: 24 }}>
        {t("updateBanner.message", updateInfo.latestVersion)}
      </Text>
      <TouchableOpacity
        onPress={() => Linking.openURL(updateInfo.storeUrl)}
        style={{ backgroundColor: colors.lime, paddingVertical: 12, paddingHorizontal: 32, borderRadius: 8 }}
      >
        <Text style={{ color: colors.pitch, fontWeight: "700", fontSize: 15 }}>
          {t("updateBanner.updateNow")}
        </Text>
      </TouchableOpacity>
    </View>
  );
}

// The web build is an admin-only reporting portal (no App Store/Play Store
// to point regular players to) — skip the mobile tab bar entirely and go
// straight to the Admin screens, or a plain "not authorized" message for
// anyone who isn't an admin.
function WebAdminPortal() {
  const { profile } = useAuth();
  const isAdmin = !!(profile?.is_admin || profile?.is_super_admin);

  if (!isAdmin) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.chalk, padding: 24 }}>
        <Text style={{ fontSize: 16, color: colors.ink, textAlign: "center" }}>
          This portal is for admins only.
        </Text>
      </View>
    );
  }
  return <AdminStackScreen />;
}

function MainTabs() {
  const { conversations, updateInfo } = useApp();
  const { profile } = useAuth();
  const { t } = useLocale();
  const hasUnread = conversations.some((c) => c.unread);
  const isAdmin = !!(profile?.is_admin || profile?.is_super_admin);

  if (Platform.OS === "web") {
    return <WebAdminPortal />;
  }

  if (updateInfo?.forceUpdate) {
    return <ForceUpdateScreen updateInfo={updateInfo} />;
  }

  if (!profileIsComplete(profile)) {
    return <CompleteProfileScreen />;
  }

  return (
    <View style={{ flex: 1 }}>
      <UpdateBanner />
      <Tab.Navigator
        screenOptions={({ route }) => ({
          headerShown: false,
          tabBarActiveTintColor: colors.lime,
          tabBarInactiveTintColor: colors.slate,
          tabBarStyle: { backgroundColor: colors.card, borderTopColor: colors.line },
          tabBarIcon: () => <Text style={{ fontSize: 18 }}>{ICONS[route.name]}</Text>,
          tabBarLabel: t(`tabs.${TAB_KEYS[route.name]}`),
          tabBarBadge: route.name === "Messages" && hasUnread ? " " : undefined,
          tabBarBadgeStyle: { backgroundColor: colors.warn, minWidth: 9, height: 9, borderRadius: 5 },
        })}
      >
        <Tab.Screen name="Games" component={GamesStackScreen} />
        <Tab.Screen name="Bookings" component={BookingsScreen} />
        <Tab.Screen name="Messages" component={MessagesStackScreen} />
        {isAdmin ? (
          <Tab.Screen name="Admin" component={AdminStackScreen} />
        ) : (
          <Tab.Screen
            name="Support"
            component={SupportPlaceholder}
            listeners={{
              tabPress: (e) => {
                e.preventDefault();
                openWhatsAppSupport(t, profile?.name);
              },
            }}
          />
        )}
        <Tab.Screen name="Profile" component={ProfileScreen} />
      </Tab.Navigator>
    </View>
  );
}

function AuthNavigator({ initialRouteName }) {
  return (
    <AuthStack.Navigator screenOptions={{ headerShown: false }} initialRouteName={initialRouteName}>
      <AuthStack.Screen name="Login" component={LoginScreen} />
      <AuthStack.Screen name="Register" component={RegisterScreen} />
      <AuthStack.Screen name="ForgotPassword" component={ForgotPasswordScreen} />
      <AuthStack.Screen name="ResetPassword" component={ResetPasswordScreen} />
    </AuthStack.Navigator>
  );
}

// Maps the deep links Supabase/Stripe redirect back into, e.g.
// soccerleagueorlando://reset-password  ->  AuthStack.ResetPassword
const linking = {
  prefixes: [Linking.createURL("/"), "soccerleagueorlando://"],
  config: {
    screens: {
      ResetPassword: "reset-password",
    },
  },
};

export default function RootNavigator() {
  const { isLoading, isAuthenticated, passwordRecovery } = useAuth();

  if (isLoading) {
    return (
      <View style={{ flex: 1, alignItems: "center", justifyContent: "center", backgroundColor: colors.chalk }}>
        <ActivityIndicator size="large" color={colors.turf} />
      </View>
    );
  }

  // Establishing the recovery session from the reset-password deep link
  // makes isAuthenticated true (see AuthContext.handleAuthDeepLink) — this
  // takes priority so the user lands on ResetPassword instead of being
  // dropped straight into the main app mid-reset.
  return (
    <NavigationContainer linking={linking}>
      {passwordRecovery ? (
        <AuthNavigator initialRouteName="ResetPassword" />
      ) : isAuthenticated ? (
        <MainTabs />
      ) : (
        <AuthNavigator initialRouteName="Login" />
      )}
    </NavigationContainer>
  );
}
