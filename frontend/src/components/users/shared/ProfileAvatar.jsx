import { useState } from 'react'
import { UserRound } from 'lucide-react'
import { useProfilePhoto } from '../../../services/profilePhoto'

function AvatarContent({ image, iconSize }) {
  const [failed, setFailed] = useState(false)

  return image && !failed
    ? <img src={image} alt="" onError={() => setFailed(true)} />
    : <UserRound size={iconSize} />
}

export default function ProfileAvatar({ user, className, iconSize = 21 }) {
  const image = useProfilePhoto(user)

  return (
    <span className={`profile-avatar ${className}`} aria-hidden="true">
      <AvatarContent key={image} image={image} iconSize={iconSize} />
    </span>
  )
}
