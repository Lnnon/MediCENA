# CHO disease alert and notification demo

This guide shows how to demonstrate a saved CHO review and real in-app advisory notifications with the imported CSV. The demo creates notifications for matching accounts in this application, while keeping the imported case records and review history separate from live GIS records. Demo SMS is disabled.

## Import the demo data

The sample contains 12 monthly **Dengue Test** records for **Ibabang Iyam**. The six months before October 2026 contain 10 cases each. October has 25 cases, an increase of 15 cases or 150%, which passes the default signal threshold.

1. Sign in to a local or staging CHO account and open **Monitoring → Analytics**.
2. In **Data source**, click **Import CSV**.
3. Set **Import destination** to **Isolated test workspace**.
4. Enter a dataset name, such as `Panelist notification demo`.
5. Upload [`cho_notification_flow_test.csv`](test-data/cho_notification_flow_test.csv).
6. Click **Import into test workspace**. The new dataset is selected automatically.
7. Click **Disease Alerts** to jump to the review queue.

If you imported an older copy with **Test Barangay**, import this updated CSV again. The barangay must match the accounts that should receive the in-app notification.

## Show the working notification flow

1. Open the **Dengue Test · Ibabang Iyam** signal with **Review signal**.
2. Enter a review note and select **Mark Under Review**. This decision is saved with the demo dataset.
3. Enter another note and select **Verify Signal**. The verified status and review audit are saved.
4. Select **Prepare Health Advisory**. Check the active BHC staff and patient recipient counts for Ibabang Iyam.
5. Review the message, enter a CHO publication note, and select **Send Demo Advisory**.
6. The queue confirms how many BHC and patient accounts received in-app notifications. Sign in to matching BHC and patient accounts to show the notifications in their notification lists.

The demo notification is a real, saved in-app notification. It uses the regular notification list and target pages. It does not queue SMS, so no mobile number receives a text during the panel demo. If there are no active BHC or patient accounts for the signal's barangay, the app will block the send and show the recipient count.

### What is saved

- CHO status changes, reviewer notes, publication notes, and the sent advisory are saved on the imported test dataset.
- BHC and patient in-app notifications are saved in the normal notification records, tagged as a demo advisory.
- The synthetic case rows do not enter live GIS, and this flow does not change stock, patient records, or live surveillance signals.
- Demo notifications are limited to active BHC staff and active patients whose registered barangay matches the signal.
- SMS is intentionally disabled for this demo path.

Demo review and notification actions are enabled by default when Django `DEBUG` is on. They are disabled by default when `DEBUG` is off; enable them explicitly in a staging environment with `DEMO_TEST_NOTIFICATIONS_ENABLED=true` if you need the panel demo there.

## Actual live notification flow

The live flow uses **Live GIS case reports** and the regular persisted `DiseaseSurveillanceSignal` records.

1. Select **Live GIS case reports** in **Data source**.
2. Ensure the same disease and barangay have a complete latest month and the six preceding months. Missing months are not treated as zero.
3. Select **Refresh alerts**. The scanner compares the latest complete month with the average of the preceding six months. Default thresholds are at least **5 additional cases** and **50%** above baseline; configure `SURVEILLANCE_MIN_CASE_INCREASE` and `SURVEILLANCE_MIN_PERCENT_INCREASE` to change them.
4. CHO gets an in-app notice for a new signal. Review its evidence and add notes.
5. Mark it **Under Review**, then **Verify Signal** or **Dismiss Signal**. Notes are required.
6. For a verified signal, prepare the advisory, confirm matching recipients, and select **Send Health Advisory**.

Live advisories are precautionary and do not confirm an outbreak. The live notification service also queues its generic SMS reminder for opted-in recipients when the SMS provider is configured; the success message does not confirm SMS delivery. A live signal can be notified once, and it must be verified with at least one matching recipient.

## Troubleshooting

- **No signal:** keep disease and barangay filters at **All**, use a cutoff of October 31, 2026 or later, and confirm the demo dataset is selected.
- **No recipients:** create or use active BHC and patient demo accounts registered under **Ibabang Iyam**, then reopen the advisory recipient preview.
- **Demo send is disabled in staging:** set `DEMO_TEST_NOTIFICATIONS_ENABLED=true` for that environment and restart the backend.
- **Import fails:** make sure the CSV's `dataset_kind` remains `test`. Do not change the import destination to live verified GIS.

## Implementation locations

- Sample CSV: `docs/test-data/cho_notification_flow_test.csv`
- Demo signal review UI: `frontend/src/components/users/shared/SurveillanceReviewQueue.jsx`
- Demo import, signal, and review endpoints: `backend/core/views/analytics_imports.py`
- Persistent demo review state: `backend/core/models/analytics.py`
- Live signal screening and notification: `backend/core/analytics/surveillance_service.py`, `backend/core/views/analytics.py`
