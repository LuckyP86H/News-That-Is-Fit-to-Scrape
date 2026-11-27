'use server';

// Server actions: the console's Temporal client surface (plan Step 5).
// "Run now" starts a workflow; Approve / Reject send Updates (executeUpdate),
// whose validator refusals are returned to the page and shown as errors.
import { readDeepDive } from '@/lib/editions';
import { approveEdition, getDeepDive, getProgress, rejectEdition, startDeepDive, startEdition } from '@/lib/temporal';

export async function getProgressAction(date: string) {
  return getProgress(date);
}

export async function startDeepDiveAction(storyId: number) {
  return startDeepDive(storyId);
}

export async function getDeepDiveAction(storyId: number) {
  return getDeepDive(storyId);
}

export async function readDeepDiveAction(storyId: number) {
  return readDeepDive(storyId);
}

export async function runNowAction(date: string) {
  return startEdition(date);
}

export async function approveAction(date: string) {
  return approveEdition(date);
}

export async function rejectAction(date: string) {
  return rejectEdition(date);
}
