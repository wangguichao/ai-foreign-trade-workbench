import { useState } from 'react'
import { Icon } from './icons'

export function CompareSlider({
  before,
  after,
  derivedParent,
}: {
  before: string
  after: string
  derivedParent: boolean
}) {
  const [position, move] = useState(50)
  const label = derivedParent ? '上版棚拍' : '原始实拍'
  return (
    <div className="split-photo">
      <img src={after} alt="AI 棚拍" />
      <img
        src={before}
        alt={label}
        style={{ clipPath: 'inset(0 ' + (100 - position) + '% 0 0)' }}
      />
      <span>{label}</span>
      <span>AI 棚拍</span>
      <div className="split-line" style={{ left: position + '%' }}>
        <b>
          <Icon name="compare" size={24} />
        </b>
      </div>
      <input
        type="range"
        min="0"
        max="100"
        value={position}
        aria-label="原图与 AI 棚拍对比"
        aria-valuetext={label + '显示 ' + position + '%'}
        onChange={(event) => move(event.target.valueAsNumber)}
      />
    </div>
  )
}
