# Janus Chrome Extension — ISA Compliance & Call Disposition Enforcement

**Codename:** Janus  
**Purpose:** Ensure 100% of ISA calls, texts, and emails are properly dispositioned, tagged, staged, and logged before the ISA can advance to the next lead. Janus watches both directions: it enforces agent input compliance and syncs that data back to the Hephaestus dashboard.

---

## 1. Architecture

Manifest V3.

- **Content Script (`content.js`)**
  - Runs on `https://*.followupboss.com/*`
  - Injects a disposition enforcement overlay into the FUB UI
  - Intercepts call state changes by observing DOM mutations and (optionally) FUB's internal event bus if exposed
- **Background Service Worker (`background.js`)**
  - Maintains the "call session" state machine
  - Handles outgoing API calls to `isa-web.theperry.group/api/janus/*`
  - Queues actions if offline, flushes when connection returns
- **Popup (`popup.html`)**
  - Quick-settings and session summary for the ISA
  - Shows today's Janus score (compliance rate)

---

## 2. Integration Points

### 2.1 Follow Up Boss (Primary Surface)
Janus observes the FUB lead detail page. It does not replace FUB; it augments it.

- **Call Start Detection:** FUB's dialer button click or call timer appearance triggers `CALL_START` event.
- **Call End Detection:** Call timer disappears, "Save Call" button appears, or FUB's native call panel closes.
- **Lead Context Extraction:** Scrape `personId`, `lead source`, `current stage`, `assigned ISA`, and existing tags from the DOM or URL.

### 2.2 Hephaestus API (Data Sink)
All Janus enforcement data POSTs to the Worker:

- `POST /api/janus/disposition` — Log a completed disposition
- `POST /api/janus/session` — Start/end a call session
- `POST /api/janus/compliance-check` — Ask the backend if this lead has required data
- `GET /api/janus/isa-config` — Fetch expected tags, stages, dispositions for this team

---

## 3. Data Dictionary

### 3.1 Expected Sources (from `leads.source`)
The extension should recognize and validate these lead sources. Unknown sources trigger a warning:

| Source | Tag Suggestion | Priority |
|--------|----------------|----------|
| `Zillow` | `ISA - Speed to Lead` | High |
| `Realtor.com` | `ISA - Speed to Lead` | High |
| `Ylopo` | `ISA - Ylopo` | Medium |
| `Facebook` | `ISA - Social` | Medium |
| `Open House` | `ISA - Open House` | Medium |
| `Referral` | `ISA - Referral` | High |
| `Expired` | `ISA - Expired` | Medium |
| `FSBO` | `ISA - FSBO` | Medium |
| `Circle Prospecting` | `ISA - Geo` | Medium |
| `Manual / CSV` | `ISA - Manual` | Low |

### 3.2 Expected Stages (from `lead_stage_map`)
Janus enforces stage progression rules. A call must result in a stage change or a justified reason why not.

| Stage | Category | Next Likely Stage After Call |
|-------|----------|------------------------------|
| `New` | Entry | `Attempting Contact` |
| `Attempting Contact` | Active | `Contacted` or `Nurture` |
| `Contacted` | Active | `Appointment Set` or `Transferring` |
| `Appointment Set` | Conversion | `Showing` or `Met with Customer` |
| `Showing` | Conversion | `Met with Customer` or `Contract` |
| `Met with Customer` | Conversion | `Contract` or `Active` |
| `Transferring` | Handoff | `Transferred` |
| `Nurture` | Parked | `Contacted` (on re-engagement) |
| `Closed` | Terminal | — |

### 3.3 Mandatory Dispositions
Every call must have exactly one disposition. Janus blocks navigation until selected:

| Disposition | Requires Note | Requires Tag | Stage Change |
|-------------|---------------|--------------|--------------|
| `Voicemail` | Yes (template) | `ISA - VM Left` | Optional |
| `No Answer` | No | `ISA - No Answer` | No |
| `Conversation` | Yes (summary) | `ISA - Conversation` | Yes |
| `Callback Requested` | Yes (time) | `ISA - Callback` | No |
| `Wrong Number` | Yes | `ISA - Wrong Number` | `Closed` |
| `Do Not Call` | Yes (reason) | `ISA - DNC` | `Closed` |
| `Appointment Scheduled` | Yes (date/time) | `ISA - Appointment Set` | `Appointment Set` |
| `Transferred to Agent` | Yes (agent name) | `ISA - Transfer Ready` | `Transferring` |
| `Not Interested` | Yes | `ISA - Nurture` | `Nurture` |
| `Follow Up Later` | Yes (date) | `ISA - Follow Up` | `Nurture` |
| `Already Under Contract` | Yes | `ISA - Closed` | `Closed` |

### 3.4 Expected Tags (Canonical Set)
Janus should pre-fill or enforce these tags. Any tag outside this set triggers an "unrecognized tag" warning.

**Action Tags:**
- `ISA - VM Left`
- `ISA - No Answer`
- `ISA - Conversation`
- `ISA - Callback`
- `ISA - Wrong Number`
- `ISA - DNC`
- `ISA - Appointment Set`
- `ISA - Transfer Ready`
- `ISA - Nurture`
- `ISA - Follow Up`
- `ISA - Closed`

**Quality Tags (for QA/Compliance):**
- `ISA - Speed to Lead < 5min`
- `ISA - First Touch`
- `ISA - Re-engagement`
- `ISA - High Intent`

**Source Tags (auto-applied, not manually):**
- `ISA - Zillow`
- `ISA - Ylopo`
- `ISA - Social`
- `ISA - Referral`

### 3.5 Note Templates
Janus should offer structured note templates based on disposition. Notes must be non-empty.

| Disposition | Template |
|-------------|----------|
| `Voicemail` | `VM: Left message about [market update / property / follow-up]. Will retry [timeframe].` |
| `Conversation` | `CONV: Spoke with [name]. Discussed [topic]. Objection: [objection]. Next step: [action]. Sent [materials].` |
| `Appointment Scheduled` | `APPT: Scheduled for [date] at [time]. Showing [address]. ISA confirmed phone and email.` |
| `Transferred to Agent` | `TRANSFER: Warm transferred to [agent name] at [time]. Buyer criteria: [criteria]. Pre-qualified: [yes/no].` |
| `Callback Requested` | `CB: Requested callback [time/date]. Reason: [reason]. Best number: [number].` |
| `Wrong Number` | `WRONG: Number incorrect. Attempted [alternative]. Removed from active dialer.` |
| `Do Not Call` | `DNC: Requested no contact. Reason: [reason]. Added to suppression list.` |
| `Not Interested` | `NURTURE: Not interested at this time. Follow-up scheduled [date]. Will re-engage via [channel].` |

### 3.6 SMS / Email Dispositions
Every outbound SMS or email must also be dispositioned if it is the first touch of the day on that lead:

| Type | Required Follow-up |
|------|-------------------|
| `SMS Sent` | Log `ISA - SMS Sent`. If reply received within 15min, log `ISA - SMS Replied`. |
| `Email Sent` | Log `ISA - Email Sent`. If opened/clicked tracked, log engagement. |
| `No SMS Reply > 24h` | Auto-flag lead for call attempt. |

---

## 4. Call Session State Machine

Janus tracks each interaction through this state machine:
IDLE → DIALING → RINGING → CONNECTED → WRAP_UP → DISPOSITION → SYNCED → IDLE

- **IDLE:** No active call. Janus monitors for dialer interaction.
- **DIALING:** Dialer clicked or number dialed. Timer starts.
- **RINGING:** FUB shows "calling" state (if detectable).
- **CONNECTED:** Call timer > 0 or FUB shows active call. Janus records `call_start_time`.
- **WRAP_UP:** Call ends (timer stops). Janus immediately locks the UI and shows the disposition modal.
- **DISPOSITION:** ISA selects disposition, adds note, confirms/changes stage, applies tags. Janus validates all required fields.
- **SYNCED:** Data POSTs to `/api/janus/disposition` and to FUB native fields. On 200 OK, Janus unlocks the UI.
- **IDLE:** ISA can proceed to next lead.

**Enforcement:** If the ISA tries to close the tab, click another lead, or navigate away during `WRAP_UP` or `DISPOSITION`, Janus shows a browser-native `beforeunload` warning. The FUB UI overlay remains modal.

---

## 5. Compliance Rules (Hard Stops)

The ISA **cannot** advance until all of the following are true:

1. **Disposition selected** from the canonical list.
2. **Note is non-empty** and meets minimum length (20 characters).
3. **Stage is updated** OR "No Stage Change" is explicitly justified with a reason.
4. **At least one ISA tag** is applied.
5. **If `Conversation` or `Appointment Scheduled`:** A follow-up task or appointment is created in FUB.
6. **If `Transferred to Agent`:** The transfer event is logged in Hephaestus (POST to `/api/janus/transfer`).
7. **If call duration > 0 but < 10 seconds:** Disposition cannot be `Conversation`. Must be `Wrong Number`, `No Answer`, or `Voicemail`.

---

## 6. API Contract (Extension → Hephaestus)

### `POST /api/janus/session`
```json
{
  "event": "start|end",
  "person_id": 12345,
  "isa_fub_user_id": 678,
  "timestamp": 1714789200,
  "source": "detected_from_dom"
}
```

### `POST /api/janus/disposition`
```json
{
  "person_id": 12345,
  "call_id": 98765,
  "isa_fub_user_id": 678,
  "disposition": "Conversation",
  "duration_seconds": 184,
  "note": "CONV: Spoke with John...",
  "tags": ["ISA - Conversation", "ISA - High Intent"],
  "from_stage": "Attempting Contact",
  "to_stage": "Contacted",
  "appointment_scheduled": false,
  "transfer_logged": false,
  "timestamp": 1714789264
}
```

### `POST /api/janus/transfer`
```json
{
  "person_id": 12345,
  "call_id": 98765,
  "from_isa_id": 678,
  "to_agent_id": 901,
  "transfer_method": "warm|cold|email_intro",
  "buyer_criteria": "3bd/2ba, $400-500k, South Draper",
  "pre_qualified": true,
  "notes": "Pre-qualified via lender partner.",
  "timestamp": 1714789264
}
```

### `GET /api/janus/isa-config`
Returns the canonical tags, stages, dispositions, and goals for this team so the extension does not hardcode them.

---

## 7. Configuration & Onboarding

When an ISA installs Janus, they authenticate via the same cookie/session as `isa-web.theperry.group`. The extension reads `isa-web.theperry.group/api/auth/me` to identify the ISA.

Team admins configure the canonical set via the Manager Dashboard (`/manager`):
- Add/remove dispositions
- Adjust note templates
- Set stage progression rules
- Toggle strict mode (cannot skip any field) vs. guided mode (warnings only)

---

## 8. Error Handling & Offline Mode

- **FUB DOM changes:** If FUB updates its UI and selectors break, Janus falls back to a floating action button that the ISA can click to manually trigger the disposition modal.
- **API down:** Dispositions are queued in IndexedDB. Janus retries every 30 seconds. If the queue exceeds 50 items, it warns the ISA.
- **Auth expires:** If `GET /api/auth/me` returns 401, Janus shows a "Re-login required" overlay pointing to `isa-web.theperry.group`.
- **Duplicate prevention:** Dispositions are keyed by `call_id + person_id`. Janus will not POST the same disposition twice.

---

## 9. Success Metrics

Janus tracks its own effectiveness:

| Metric | Target |
|--------|--------|
| Disposition coverage | 100% of calls |
| Avg time to disposition | < 30 seconds after hangup |
| Note completion rate | 100% |
| Stage change accuracy | > 95% match to admin-defined rules |
| Tag compliance | 100% canonical tags only |
| Offline queue drain | < 5 minutes |

---

## 10. Privacy & Permissions

Manifest permissions required:
- `host_permissions`: `https://*.followupboss.com/*`, `https://isa-web.theperry.group/*`
- `permissions`: `storage`, `activeTab`, `background`
- No microphone, camera, or clipboard access.

All call metadata is scrubbed of PII before logging unless it is required for the business record (name, phone, address are expected in FUB already).

---

## 11. Future Roadmap

- **Auto-transcription integration:** If FUB enables call recording, Janus could suggest dispositions via LLM analysis.
- **Predictive next-best-action:** Suggest the next lead to call based on speed-to-lead and response probability.
- **Voice sentiment overlay:** If call audio is accessible (with permission), surface real-time coaching prompts.

---

**Version:** 1.0.0  
**Owner:** Operations / ISA Team Lead  
**Last Updated:** 2026-05-04
