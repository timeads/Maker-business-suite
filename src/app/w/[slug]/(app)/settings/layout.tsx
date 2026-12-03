/**
 * Workspace Settings: the one place every setting lives. Its list of sections
 * (the workspace's own, then one entry per tool on the plan) is the Settings
 * menu in the panel beside the rail, decided by `settingsNav()` through the
 * navigation model. Each screen names itself (`SectionHeading`, the page's
 * h1) and still checks for itself who may open and change it. Forms read
 * best narrow, so Settings keeps to a narrower column than the tools.
 */
export default function SettingsLayout({ children }: { children: React.ReactNode }) {
  return <div className="flex w-full max-w-[880px] min-w-0 flex-col gap-6">{children}</div>;
}
