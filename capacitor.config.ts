import type { CapacitorConfig } from '@capacitor/cli';

const config: CapacitorConfig = {
  appId: 'com.aeorsyn.dreadcam',
  appName: 'DREADCAM',
  webDir: 'dist',
  android: {
    allowMixedContent: true,
    backgroundColor: '#050607',
  },
  server: {
    androidScheme: 'https',
  },
};

export default config;
