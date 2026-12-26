import { useNavigate } from 'react-router-dom'
import { Icon } from './Icon'

export default function BackButton({ onBack, className = '' }: { onBack?: () => void; className?: string }) {
  const navigate = useNavigate()
  function goBack() {
    if (onBack) return onBack()
    if (window.history.state?.idx > 0) navigate(-1)
    else navigate('/', { replace: true })
  }

  return (
    <button type="button" className={'back-arrow ' + className} onClick={goBack}>
      <Icon name="back" />返回
    </button>
  )
}
