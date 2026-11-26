/*
  BoreholeWatch ESP32 + HC-SR04 example
  Wiring example (check your board and sensor voltage levels):
    HC-SR04 TRIG -> GPIO 5
    HC-SR04 ECHO -> GPIO 18 through a suitable 5V-to-3.3V level divider
    VCC -> suitable regulated supply, GND -> common GND
  Configure the API URL and device token in the constants below.
*/
#include <WiFi.h>
#include <HTTPClient.h>

const char* WIFI_SSID = "YOUR_WIFI_NAME";
const char* WIFI_PASSWORD = "YOUR_WIFI_PASSWORD";
const char* API_URL = "https://YOUR-DEPLOYED-APP.onrender.com/api/telemetry";
const char* DEVICE_TOKEN = "PASTE_DEVICE_TOKEN_FROM_ADMIN";

const int TRIG_PIN = 5;
const int ECHO_PIN = 18;
const float CALIBRATED_CAPACITY_CM = 300.0; // Set after site calibration

float measureDistanceCm() {
  digitalWrite(TRIG_PIN, LOW); delayMicroseconds(3);
  digitalWrite(TRIG_PIN, HIGH); delayMicroseconds(10);
  digitalWrite(TRIG_PIN, LOW);
  unsigned long duration = pulseIn(ECHO_PIN, HIGH, 30000);
  if (duration == 0) return -1;
  return (duration * 0.0343f) / 2.0f;
}

void connectWiFi() {
  WiFi.begin(WIFI_SSID, WIFI_PASSWORD);
  unsigned long started = millis();
  while (WiFi.status() != WL_CONNECTED && millis() - started < 20000) delay(500);
}

void setup() {
  Serial.begin(115200);
  pinMode(TRIG_PIN, OUTPUT);
  pinMode(ECHO_PIN, INPUT);
  connectWiFi();
}

void loop() {
  if (WiFi.status() != WL_CONNECTED) connectWiFi();
  if (WiFi.status() == WL_CONNECTED) {
    float samples[5]; int count = 0;
    for (int i=0; i<5; i++) {
      float d = measureDistanceCm();
      if (d > 1 && d <= CALIBRATED_CAPACITY_CM) samples[count++] = d;
      delay(150);
    }
    if (count > 0) {
      // Median filter to reduce isolated noisy readings.
      for (int i=0; i<count-1; i++) for (int j=i+1; j<count; j++)
        if (samples[j] < samples[i]) { float t=samples[i]; samples[i]=samples[j]; samples[j]=t; }
      float distance = samples[count/2];
      float level = constrain(((CALIBRATED_CAPACITY_CM-distance)/CALIBRATED_CAPACITY_CM)*100.0f,0,100);
      HTTPClient http;
      http.begin(API_URL);
      http.addHeader("Content-Type","application/json");
      http.addHeader("x-device-token",DEVICE_TOKEN);
      String body = "{\"distanceCm\":" + String(distance,1) + ",\"levelPercent\":" + String(level,1) + "}";
      int code = http.POST(body);
      Serial.printf("Telemetry response: %d | %s\n", code, body.c_str());
      http.end();
    } else Serial.println("No valid ultrasonic echo; no telemetry sent.");
  }
  delay(30000); // Send every 30 seconds; adjust to approved test interval.
}
