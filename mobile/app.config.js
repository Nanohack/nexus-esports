module.exports = ({ config }) => ({
  ...config,
  name: 'Nexus Esports',
  slug: 'nexus-esports',
  scheme: 'nexusesports',
  version: '0.1.0',
  orientation: 'portrait',
  userInterfaceStyle: 'dark',
  icon: './assets/icon.png',
  ios: {
    bundleIdentifier: 'site.masoomakhan.nexusesports',
    supportsTablet: true,
    usesAppleSignIn: true,
    buildNumber: '1'
  },
  android: {
    package: 'site.masoomakhan.nexusesports',
    versionCode: 1,
    adaptiveIcon: { foregroundImage: './assets/icon.png', backgroundColor: '#0a0f1d' },
    ...(process.env.GOOGLE_SERVICES_FILE ? { googleServicesFile: process.env.GOOGLE_SERVICES_FILE } : {})
  },
  plugins: [
    'expo-secure-store', 'expo-web-browser', 'expo-apple-authentication',
    ['expo-notifications', { color: '#9f7aea', defaultChannel: 'nexus-activity' }],
    ['expo-splash-screen', { image: './assets/icon.png', backgroundColor: '#0a0f1d', imageWidth: 172 }]
  ],
  ...(process.env.EXPO_PUBLIC_EAS_PROJECT_ID ? { extra: { eas: { projectId: process.env.EXPO_PUBLIC_EAS_PROJECT_ID } } } : {})
});
