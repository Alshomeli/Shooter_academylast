import { familyPaymentsEnabled } from './family-receipt-queue.ts';
import { supabase } from './supabase.ts';
import { familyReceiptStoragePath, isFamilyReceiptId, prepareFamilyReceiptIntake, validateFamilyReceiptProof } from './family-receipt-intake.ts';
import type { FamilySubscriptionDue } from './family-payment-allocation.ts';

/**
 * Staging-only integration. Do not wire this to production UI until SQL migrations
 * and storage/RLS policies are validated against an isolated Supabase project.
 * A submission creates a pending review; it never posts or approves money.
 */
export async function submitFamilyReceiptForReview(
  dues: FamilySubscriptionDue[],
  transferDate: string,
  file: File,
): Promise<string> {
  if (!familyPaymentsEnabled) throw new Error('Family receipt submissions are disabled');
  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw authError || new Error('Authentication required');

  const draft = prepareFamilyReceiptIntake(user.id, dues, transferDate, file);
  const path = familyReceiptStoragePath(user.id, crypto.randomUUID(), file.type);
  const { error: uploadError } = await supabase.storage
    .from('payment-proofs').upload(path, file, { upsert: false, contentType: file.type });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase.rpc('submit_family_payment_receipt', {
    p_subscription_ids: draft.subscriptionIds,
    p_proof_path: path,
    p_transfer_date: draft.transferDate,
  });
  // An RPC can commit even if the network response is lost. Never delete the
  // uploaded evidence on an ambiguous failure: it may now be referenced.
  if (error) throw error;
  if (typeof data !== 'string') throw new Error('Receipt submission could not be confirmed');
  return data;
}

export async function resubmitFamilyReceiptForReview(
  receiptId: string,
  transferDate: string,
  file: File,
): Promise<void> {
  if (!familyPaymentsEnabled) throw new Error('Family receipt corrections are disabled');
  if (!isFamilyReceiptId(receiptId)) throw new Error('Invalid receipt');
  validateFamilyReceiptProof(transferDate, file);

  const { data: { user }, error: authError } = await supabase.auth.getUser();
  if (authError || !user) throw authError || new Error('Authentication required');

  const path = familyReceiptStoragePath(user.id, crypto.randomUUID(), file.type);
  const { error: uploadError } = await supabase.storage
    .from('payment-proofs').upload(path, file, { upsert: false, contentType: file.type });
  if (uploadError) throw uploadError;

  const { data, error } = await supabase.rpc('resubmit_family_payment_receipt', {
    p_receipt_id: receiptId,
    p_proof_path: path,
    p_transfer_date: transferDate,
  });
  // A transport error is not proof the update failed. Do not remove possible evidence.
  if (error) throw error;
  if (data !== receiptId.toLowerCase()) throw new Error('Receipt correction could not be confirmed');
}
