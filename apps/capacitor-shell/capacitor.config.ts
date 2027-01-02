import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.ozzyl.school.staff',
  appName: 'Ozzyl School',
  webDir: '../platform-web/dist',
  server: {
    androidScheme: 'https',
    hostname: 'app.school.ozzyl.local',
    cleartext: false,
  },
  android: {
    allowMixedContent: false,
    captureInput: true,
    webContentsDebuggingEnabled: false,
  },
  plugins: {
    CapacitorHttp: {
      enabled: false,
    },
  },
};

export default config;
