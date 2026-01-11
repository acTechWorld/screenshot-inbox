# Android TWA

This folder contains the Trusted Web Activity configuration for the
Screenshot Inbox. It uses Bubblewrap to generate the native Android project.

## Current prototype target

- Package ID: `com.antoinecanard.screenshotinbox`
- Web app: `https://mac-mini-de-antoine.tail6086c9.ts.net/inbox/`

The URL is tailnet-only. Android devices must be signed into the same Tailscale
network to load the web app. For Play Store distribution, move the PWA to a
public HTTPS domain and update `twa-manifest.json` and Digital Asset Links.

## Downloadable private test build

The debug APK is copied to `../public/remember-screenshot-inbox.apk` and linked
from the Inbox page's top bar. It is served only through this machine's
Tailscale network. On Android, connect to Tailscale, open the Inbox URL, and
tap **Android app** to download and install it.

```sh
npm run android:debug
```

This debug APK uses the local Android debug key and is for private testing, not
Play Store release. Rebuilds on this machine keep the same debug key. A
release build needs a separately managed signing key and its fingerprint must
be added to `idea-radar/public/.well-known/assetlinks.json`.

For this development build, the debug-certificate association is served from
`idea-radar/public/.well-known/assetlinks.json`. It is private to this
machine's Tailscale network. A release build signed with another key needs its
own SHA-256 fingerprint added there. For Play Store distribution, use a public
HTTPS domain and its Play App Signing fingerprint.

The Android build requires JDK 17 and the Android SDK. Install Android Studio
or configure `JAVA_HOME`, `ANDROID_SDK_ROOT`, and `android/local.properties`
before running `npm run android:debug`.
