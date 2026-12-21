import { StepSource } from './step-source'
import { StepVisual } from './step-visual'
import { StepPublish } from './step-publish'
import { usePreview } from './use-preview'
import { useVisualOptions } from './visual-studio'
import type { Workspace } from './use-workspace'

const steps = [
  [1, '选品与传图'],
  [2, 'AI 棚拍出图'],
  [3, '写文案与发布'],
] as const

function Workflow({ workspace }: { workspace: Workspace }) {
  const { selection, goToStep, busy, dirty, stepBlock } = workspace
  return (
    <div id="studio-steps">
      <ol className="workflow" aria-label="AI 营销步骤">
        {steps.map(([step, label]) => {
          const active = selection.step === step
          const reason = step !== 1 || dirty ? stepBlock : ''
          return (
            <li key={step} className={active ? 'active' : selection.step > step ? 'complete' : ''}>
              <button
                disabled={busy || !!reason}
                aria-current={active ? 'step' : undefined}
                aria-describedby={reason ? 'step-hint' : undefined}
                title={reason || undefined}
                onClick={() => goToStep(step)}
              >
                <span>{step}</span>
                {label}
              </button>
            </li>
          )
        })}
      </ol>
      {stepBlock && (
        <small id="step-hint" role="status">
          {stepBlock}
        </small>
      )}
    </div>
  )
}

export function MarketingStudio({ workspace }: { workspace: Workspace }) {
  const { selection, api } = workspace
  const { image, failed } = usePreview(api, selection.assetId)
  const options = useVisualOptions()
  return (
    <>
      <Workflow workspace={workspace} />
      {failed && (
        <p className="note bad" role="alert">
          主图缩略图读取失败，请重新选择或刷新页面。
        </p>
      )}
      {selection.step === 1 && <StepSource workspace={workspace} ready={!!image} />}
      {selection.step === 2 && (
        <StepVisual workspace={workspace} ready={!!image} options={options} />
      )}
      {selection.step === 3 && <StepPublish workspace={workspace} image={image} />}
    </>
  )
}
