# Nexus Esports Android launcher

Version 1.0.0 · package site.masoomakhan.nexusesports · min API 23 · target API 35.

This launcher opens the canonical Nexus website in a browser-backed Trusted Web Activity with a Custom Tabs / browser fallback. It does not request new device permissions or store credentials. Web authentication and features remain on the live site. Website changes do not require APK updates.

The publicly distributed signed APK is in `downloads/Nexus-Esports.apk`. The signing certificate is linked to the website by `.well-known/assetlinks.json`. Do not commit signing keys, passwords, or backup archives. The owner must retain the original release key to sign updates.

## Build

Run `bash android-app/build.sh` from the repository root. Requires Linux, Java, Android SDK platform 35 and build-tools 35.0.0 (set ANDROID_SDK_ROOT), Inkscape, Python 3, curl and zip. The script generates the original logo's density variants, downloads exact compiler and AndroidX IPC dependency versions with SHA256 verification, and creates an aligned unsigned APK in a temporary directory before copying it to `android-app/output/nexus-unsigned.apk`.

Sign using the original owner-held PKCS12 keystore and Android SDK apksigner (supply its password privately). Verify via `apksigner verify --verbose --print-certs`; compare the certificate fingerprint against the website's assetlinks.json and test the APK on a physical Android device before release. Increment versionCode and versionName for updates. Never sign an update using a new key.
