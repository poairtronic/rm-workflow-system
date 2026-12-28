import {
  getDcQcActionState,
  getQcModeLabel,
  isBothQcMode,
  isProductionQcMode,
} from '../utils/vendorDcQcMode';

function assertEq<T>(actual: T, expected: T, label: string) {
  if (actual !== expected) {
    throw new Error(`${label}: expected ${String(expected)}, got ${String(actual)}`);
  }
}

export function runVendorDcQcModeTests() {
  // Mode helpers
  assertEq(isProductionQcMode('PRODUCTION'), true, 'PRODUCTION detected');
  assertEq(isProductionQcMode('BOTH'), false, 'BOTH is not PRODUCTION');
  assertEq(isProductionQcMode('RM'), false, 'RM is not PRODUCTION');
  assertEq(isBothQcMode('BOTH'), true, 'BOTH detected');
  assertEq(isBothQcMode('PRODUCTION'), false, 'PRODUCTION is not BOTH');

  // Display labels
  assertEq(getQcModeLabel('PRODUCTION', 'DUAL'), 'Do QC in Production', 'PRODUCTION label');
  assertEq(getQcModeLabel('BOTH', 'DUAL'), 'Do QC in Production (RM record-only)', 'BOTH label');
  assertEq(getQcModeLabel('RM', 'SINGLE'), 'RM QC', 'RM label');
  assertEq(getQcModeLabel(null, 'SINGLE'), 'SINGLE', 'Legacy fallback label');

  // ActiveCustodyBoard action states
  assertEq(getDcQcActionState([]), 'NONE', 'Empty DC has NONE');
  assertEq(
    getDcQcActionState([{ qcPendingQty: 0, qcMode: 'PRODUCTION' }]),
    'NONE',
    'No pending QC qty returns NONE',
  );
  assertEq(
    getDcQcActionState([{ qcPendingQty: 3, qcMode: 'PRODUCTION' }]),
    'DO_QC_IN_PRODUCTION',
    'All-PRODUCTION pending items show Do QC in Production',
  );
  assertEq(
    getDcQcActionState([
      { qcPendingQty: 3, qcMode: 'PRODUCTION' },
      { qcPendingQty: 2, qcMode: 'RM' },
    ]),
    'INSPECT_QC',
    'Mixed PRODUCTION + RM pending items still allow Inspect QC',
  );
  assertEq(
    getDcQcActionState([
      { qcPendingQty: 3, qcMode: 'PRODUCTION' },
      { qcPendingQty: 2, qcMode: 'BOTH' },
    ]),
    'INSPECT_QC',
    'Mixed PRODUCTION + BOTH pending items allow Inspect QC (record-only)',
  );
  assertEq(
    getDcQcActionState([
      { qcPendingQty: 3, qcMode: 'PRODUCTION' },
      { qcPendingQty: 0, qcMode: 'RM' },
    ]),
    'DO_QC_IN_PRODUCTION',
    'Resolved RM item + pending PRODUCTION item shows Do QC in Production',
  );

  return { pass: true, count: 14 };
}

runVendorDcQcModeTests();
