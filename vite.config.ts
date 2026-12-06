import { defineConfig } from 'vite';
import { viteSingleFile } from 'vite-plugin-singlefile';

export default defineConfig(({ mode }) => {
  const isSingleFile = mode === 'singlefile';

  return {
    plugins: isSingleFile ? [viteSingleFile()] : [],
    server: {
      host: '0.0.0.0',
      port: 5173,
    },
    build: {
      target: 'es2022',
      outDir: isSingleFile ? 'dist-single' : 'dist',
      rollupOptions: isSingleFile
        ? undefined
        : {
            output: {
              manualChunks: {
                'vendor-three': ['three'],
                'vendor-peerjs': ['peerjs'],
              },
            },
          },
    },
  };
});
