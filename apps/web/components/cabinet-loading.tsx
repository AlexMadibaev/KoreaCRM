/** Full-screen loader shown while the cabinet checks the session: logo, a moving bar and what is happening. */
export function CabinetLoading({ label }: { label: string }) {
  return <main className="crm-loading" role="status" aria-live="polite" aria-busy="true">
    <div className="crm-loading-card">
      <img className="crm-loading-logo" src="/koreacrm-logo.svg" alt="Korea Secret" width={196} height={31} />
      <div className="crm-loading-bar" aria-hidden><span /></div>
      <p className="crm-loading-label">{label}</p>
    </div>
  </main>;
}
