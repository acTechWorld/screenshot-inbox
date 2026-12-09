import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { createReadStream, statSync } from "node:fs";
import { resolve } from "node:path";

export default defineConfig({
  base: "./",
  plugins: [
    react(),
    {
      name: "android-apk-download",
      configureServer(server) {
        server.middlewares.use((request, response, next) => {
          if (!request.url?.split("?")[0].endsWith("/remember-screenshot-inbox.apk")) {
            next();
            return;
          }
          const apkPath = resolve("public/remember-screenshot-inbox.apk");
          response.statusCode = 200;
          response.setHeader("Content-Type", "application/vnd.android.package-archive");
          response.setHeader("Content-Disposition", 'attachment; filename="remember-screenshot-inbox.apk"');
          response.setHeader("Content-Length", statSync(apkPath).size);
          createReadStream(apkPath).pipe(response);
        });
      },
      configurePreviewServer(server) {
        server.middlewares.use((request, response, next) => {
          if (!request.url?.split("?")[0].endsWith("/remember-screenshot-inbox.apk")) {
            next();
            return;
          }
          const apkPath = resolve("public/remember-screenshot-inbox.apk");
          response.statusCode = 200;
          response.setHeader("Content-Type", "application/vnd.android.package-archive");
          response.setHeader("Content-Disposition", 'attachment; filename="remember-screenshot-inbox.apk"');
          response.setHeader("Content-Length", statSync(apkPath).size);
          createReadStream(apkPath).pipe(response);
        });
      },
    },
  ],
  server: {
    allowedHosts: ["mac-mini-de-antoine.tail6086c9.ts.net"],
  },
});
