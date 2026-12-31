import type { ReactElement } from 'react'
import { Link } from 'react-router-dom'

import { Icon } from '@/components/Icon'

export function BackLink(): ReactElement {
  return (
    <Link to="/remanent" className="back-link">
      <Icon name="arrow-left" /> Remanenty
    </Link>
  )
}
