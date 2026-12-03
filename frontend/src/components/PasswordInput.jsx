import { useState } from 'react'
import { Eye, EyeOff, LockKeyhole } from 'lucide-react'

export default function PasswordInput({ id, icon = false, ...props }) {
  const [visible, setVisible] = useState(false)
  const VisibilityIcon = visible ? EyeOff : Eye

  return (
    <div className="login-input">
      {icon && <LockKeyhole size={20} aria-hidden="true" />}
      <input {...props} id={id} type={visible ? 'text' : 'password'} data-preserve-case />
      <button className="password-visibility" type="button" onClick={() => setVisible((current) => !current)}
        aria-label={visible ? 'Hide password' : 'Show password'} aria-controls={id}>
        <VisibilityIcon size={19} aria-hidden="true" />
      </button>
    </div>
  )
}
