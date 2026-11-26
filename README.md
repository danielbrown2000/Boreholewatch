# BoreholeWatch — Campus Borehole Monitoring

A responsive web prototype for **Cloud + IoT: Centralized Cloud Dashboard for Monitoring Borehole Levels Across a Campus**.

## What is included
- Email/password registration and sign-in (JWT sessions; bcrypt password hashing).
- Central dashboard with borehole count, online/offline count and active alerts.
- Per-borehole latest level, sensor distance, location and last update.
- Historical telemetry API.
- Low-level and near-full alerts with acknowledgement.
- Demo-data generator and simulated reading updates.
- Authenticated device telemetry endpoint for ESP32.
- Optional MQTT subscriber (`boreholes/<BOREHOLE_CODE>/telemetry`).
- ESP32 + HC-SR04 Arduino example in `firmware/esp32_ultrasonic.ino`.

## Important project/academic note
The demo generator creates **simulated** boreholes and readings. They are not real measurements from Nasarawa State University, Keffi. The ESP32 sketch is a hardware integration example and must be calibrated and tested safely before field use. The percentage calculation assumes a calibrated vertical reference distance; it is not automatically a true water-volume measurement.

## Requirements
- Node.js 18 or later
- MongoDB database (local MongoDB or MongoDB Atlas)
- Optional MQTT broker for MQTT ingestion

## Run locally
1. Install Node.js.
2. Extract this project folder.
3. Open a terminal in the folder and run:
   ```bash
   npm install
   ```
4. Copy `.env.example` to `.env`.
5. Put your MongoDB connection string in `MONGODB_URI`.
6. Set a long random `JWT_SECRET`.
7. Set `ADMIN_EMAIL` and `ADMIN_PASSWORD` for the first administrator account. Change the example password before deployment.
8. Start:
   ```bash
   npm start
   ```
9. Open `http://localhost:3000` in a browser.
10. Sign in using the administrator email/password configured in `.env`, then select **Load demo boreholes**.

If the database is not connected, the login and dashboard cannot save or retrieve data. Check the server terminal and `GET /api/health`.

## Deploy online (Render + MongoDB Atlas)
1. Create a MongoDB Atlas cluster and database user. Allow network access from your deployment host (use the provider's recommended secure network configuration).
2. Push this folder to a GitHub repository.
3. In Render, create a **Web Service** connected to the repository.
4. Build command: `npm install`
5. Start command: `npm start`
6. Add environment variables in Render:
   - `MONGODB_URI`
   - `JWT_SECRET`
   - `ADMIN_NAME`
   - `ADMIN_EMAIL`
   - `ADMIN_PASSWORD`
   - optional `MQTT_URL`, `MQTT_USERNAME`, `MQTT_PASSWORD`
7. Deploy and open the Render URL. Keep the database credentials and device tokens private.

A free hosting tier may sleep or have usage limits. Public deployment requires internet access and correct environment configuration; this source package is not already deployed.

## Connect an ESP32
1. In the database, create a borehole record through an administrator workflow. Sign in with the configured administrator account and use **Register borehole** on the dashboard. The generated device token is shown once; copy it immediately and keep it private.
2. Retrieve that borehole's `deviceToken` from the database securely.
3. Put Wi-Fi credentials, deployed API URL, device token and calibrated reference distance into the firmware sketch.
4. Install the ESP32 board package and upload the sketch using Arduino IDE.
5. Use a safe test rig first. HC-SR04 ECHO is commonly 5V; protect ESP32 GPIO with an appropriate voltage divider/level shifter.
6. Check the dashboard after the device posts telemetry.

### HTTP telemetry format
`POST /api/telemetry`
Header: `x-device-token: YOUR_DEVICE_TOKEN`
JSON body:
```json
{"distanceCm": 92.4, "levelPercent": 69.2}
```
`distanceCm` is required. If `levelPercent` is omitted, the server calculates a relative percentage using the borehole's configured `capacityCm`.

### MQTT telemetry (optional)
Configure `MQTT_URL` and optional credentials. Publish JSON to:
`boreholes/NSUK-01/telemetry`
Example payload:
```json
{"distanceCm":92.4,"levelPercent":69.2}
```
The topic's borehole code must match a registered borehole. Use broker authentication, TLS and per-device topic permissions in a real deployment.

## Main API
- `POST /api/auth/register`
- `POST /api/auth/login`
- `GET /api/auth/me` (JWT)
- `GET /api/summary` (JWT)
- `GET /api/boreholes` (JWT)
- `GET /api/boreholes/:id/readings` (JWT)
- `GET /api/alerts` (JWT)
- `PATCH /api/alerts/:id/acknowledge` (JWT)
- `POST /api/telemetry` (device token)
- `POST /api/demo/seed` (administrator JWT)
- `POST /api/demo/tick` (administrator JWT)

## Known prototype limitations / next development steps
- Add a full administrator screen for registering boreholes and securely issuing/revoking device tokens.
- Add password reset, email verification, rate limiting, audit logs and stricter production security review.
- Add pagination and retention policies for long-term telemetry.
- Add configurable offline detection based on last-seen time.
- Add TLS MQTT broker setup and per-device authentication.
- Confirm borehole/tank geometry, sensor mounting, calibration and low-level thresholds with campus facilities staff.
- The dashboard refreshes periodically; it is not a certified safety or pump-control system. It does not operate pumps.
