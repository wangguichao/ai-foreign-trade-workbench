import Workbench from './workbench'
export const dynamic = 'force-dynamic'
export default function Page() {
  return <Workbench port={process.env.API_PORT || '18901'} />
}
