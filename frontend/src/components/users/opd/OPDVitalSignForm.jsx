import { getStoredUser, getUserDisplayName } from '../../../services/authUser'
import { RecordedDateTimeInput, VitalSignInputs } from '../shared/VitalSignHistory'
import './OPDVitalSignForm.css'

export function OPDVitalSignFields() {
  return <>
    <div className="mc-modal-fields">
      <label><span>OPD recorded date &amp; time *</span><RecordedDateTimeInput name="recorded_at" /></label>
      <label><span>Recorded / prepared by</span><input value={getUserDisplayName(getStoredUser())} readOnly /></label>
    </div>
    <VitalSignInputs required />
  </>
}

export default function OPDVitalSignForm({ id, onSubmit, children }) {
  return (
    <form id={id} className="mc-modal-form mc-modal-panel mc-modal-workflow-column opd-vital-sign-form" onSubmit={onSubmit}>
      <h3 className="mc-modal-panel-heading">Record New OPD Vital Signs</h3>
      <OPDVitalSignFields />
      {children}
    </form>
  )
}
