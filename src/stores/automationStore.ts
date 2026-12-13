import { create } from 'zustand';
import { persist } from 'zustand/middleware';
import { invoke } from '@tauri-apps/api/core';
import { showInAppToast } from '@/components/common/InAppToast';

export interface AutomationJob {
  id: string;
  title: string;
  executor: 'cmd' | 'powershell';
  scriptPath: string;
  command: string;
  args?: string;
  createdAt: string;
}

interface AutomationState {
  jobs: AutomationJob[];
  addJob: (job: Omit<AutomationJob, 'id' | 'createdAt'>) => void;
  deleteJob: (id: string) => void;
  updateJob: (id: string, job: Partial<AutomationJob>) => void;
  runJob: (id: string) => Promise<boolean>;
}

export const useAutomationStore = create<AutomationState>()(
  persist(
    (set, get) => ({
      jobs: [],
      addJob: (job) => set((state) => ({
        jobs: [{
          ...job,
          id: Date.now().toString(),
          createdAt: new Date().toISOString(),
        }, ...state.jobs],
      })),
      deleteJob: (id) => set((state) => ({
        jobs: state.jobs.filter((j) => j.id !== id),
      })),
      updateJob: (id, updated) => set((state) => ({
        jobs: state.jobs.map((j) => j.id === id ? { ...j, ...updated } : j),
      })),
      /**
       * Run a job, and report what actually happened.
       *
       * The Rust command used to spawn and answer "Success" straight away, and the
       * store returned `true` for anything that did not throw — so a script that
       * exited non-zero, or failed to parse, was reported as a successful run. It
       * also dropped `args`, which the job carries and the modal displays. The
       * command now waits and returns the exit status and the tail of its output.
       */
      runJob: async (id) => {
        const job = get().jobs.find(j => j.id === id);
        if (!job) return false;

        try {
          if (job.executor === 'powershell' && !job.scriptPath.toLowerCase().endsWith('.ps1')) {
            showInAppToast('Please select the actual .ps1 file, not a folder.');
            return false;
          }
          const res = await invoke<{
            ok: boolean;
            exit_code: number | null;
            output: string;
          }>('run_native_script', {
            executor: job.executor,
            scriptPath: job.scriptPath,
            // Split the way a shell would, without a shell involved.
            args: (job.args ?? '').match(/"[^"]*"|\S+/g)?.map((a) => a.replace(/^"/, '').replace(/"$/, '')) ?? [],
          });

          if (res?.ok) {
            showInAppToast(
              res.output ? `Ran ${job.title} · ${lastLine(res.output)}` : `Ran ${job.title}`
            );
            return true;
          }

          const code = res?.exit_code ?? 'unknown';
          showInAppToast(
            `${job.title} failed (exit ${code})${res?.output ? `: ${lastLine(res.output)}` : ''}`
          );
          return false;
        } catch (error) {
          // The message matters: it usually says Node, the interpreter or the file
          // is missing, which is the whole answer.
          showInAppToast(
            `${job.title} could not run: ${(error as { message?: string })?.message ?? String(error)}`
          );
          return false;
        }
      }
    }),
    { name: 'thetodo-automation-jobs' }
  )
);

/** The last non-empty line of a script's output, for a one-line toast. */
function lastLine(text: string): string {
  const line = text.split(/\r?\n/).map((l) => l.trim()).filter(Boolean).pop() ?? '';
  return line.length > 90 ? `${line.slice(0, 90)}…` : line;
}
