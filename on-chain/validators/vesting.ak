use aiken/collection/list
use aiken/interval.{Finite}
use cardano/address.{from_verification_key}
use cardano/assets.{AssetName, PolicyId, from_asset}
use cardano/transaction.{
  InlineDatum, Input, Output, OutputReference, Transaction, ValidityRange,
  placeholder,
}
use contracts_library/settings/types.{SettingsDatum}
use contracts_library/settings/utils.{get_settings_datum}
use helpers.{mock_output_reference}

// Vesting vault guarded by the protocol's contracts-library Settings UTxO.
//
// A funder locks assets for a beneficiary until `unlock_at` (POSIX ms).
// - The beneficiary can claim once the deadline has passed.
// - The funder can cancel before the deadline (and only then).
// - Either path is refused while the protocol is paused through Settings,
//   read from a reference input carrying the settings NFT.

/// What the protocol-wide Settings datum holds for this project.
pub type VestingSettings {
  paused: Bool,
}

/// Datum locked with each vesting position.
pub type VestingDatum {
  beneficiary: ByteArray,
  funder: ByteArray,
  unlock_at: Int,
}

pub type VestingAction {
  Claim
  Cancel
}

fn is_paused(
  tx: Transaction,
  settings_policy: PolicyId,
  settings_token_name: AssetName,
) -> Bool {
  let datum = get_settings_datum(tx, settings_policy, settings_token_name)
  expect settings: VestingSettings = datum.current
  settings.paused
}

/// True when the whole validity range starts at or after `time`.
fn starts_after(range: ValidityRange, time: Int) -> Bool {
  when range.lower_bound.bound_type is {
    Finite(lower) -> lower >= time
    _ -> False
  }
}

/// True when the whole validity range ends strictly before `time`.
fn ends_before(range: ValidityRange, time: Int) -> Bool {
  when range.upper_bound.bound_type is {
    Finite(upper) -> upper < time
    _ -> False
  }
}

validator vesting(settings_policy: PolicyId, settings_token_name: AssetName) {
  spend(
    datum: Option<VestingDatum>,
    action: VestingAction,
    _own_ref: OutputReference,
    tx: Transaction,
  ) {
    expect Some(VestingDatum { beneficiary, funder, unlock_at }) = datum
    expect !is_paused(tx, settings_policy, settings_token_name)
    when action is {
      Claim ->
        list.has(tx.extra_signatories, beneficiary) && starts_after(
          tx.validity_range,
          unlock_at,
        )
      Cancel ->
        list.has(tx.extra_signatories, funder) && ends_before(
          tx.validity_range,
          unlock_at,
        )
    }
  }

  else(_) {
    fail
  }
}

// --------------------------------- TESTS --------------------------------------

const settings_policy: PolicyId =
  #"11111111111111111111111111111111111111111111111111111111"

const settings_name: AssetName = "settings"

const alice = #"aa"

const bob = #"bb"

const unlock = 1_000_000

fn settings_input(paused: Bool) -> Input {
  Input {
    output_reference: mock_output_reference(9),
    output: Output {
      address: from_verification_key(
        #"00000000000000000000000000000000000000000000000000000000",
      ),
      value: from_asset(settings_policy, settings_name, 1),
      datum: InlineDatum(
        SettingsDatum {
          current: VestingSettings { paused },
          next: None,
          next_apply: None,
        },
      ),
      reference_script: None,
    },
  }
}

fn tx_at(signer: ByteArray, from: Int, to: Int, paused: Bool) -> Transaction {
  Transaction {
    ..placeholder,
    reference_inputs: [settings_input(paused)],
    extra_signatories: [signer],
    validity_range: interval.between(from, to),
  }
}

fn position() -> Option<VestingDatum> {
  Some(VestingDatum { beneficiary: alice, funder: bob, unlock_at: unlock })
}

test claim_after_deadline() {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx_at(alice, unlock, unlock + 100, False),
  )
}

test claim_before_deadline_fails() fail {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx_at(alice, unlock - 10, unlock + 100, False),
  )
}

test claim_by_stranger_fails() fail {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx_at(#"cc", unlock, unlock + 100, False),
  )
}

test cancel_before_deadline() {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Cancel,
    mock_output_reference(0),
    tx_at(bob, 0, unlock - 1, False),
  )
}

test cancel_after_deadline_fails() fail {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Cancel,
    mock_output_reference(0),
    tx_at(bob, 0, unlock, False),
  )
}

test paused_protocol_blocks_claim() fail {
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx_at(alice, unlock, unlock + 100, True),
  )
}

test missing_settings_input_fails() fail {
  let tx = Transaction {
    ..placeholder,
    extra_signatories: [alice],
    validity_range: interval.between(unlock, unlock + 100),
  }
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx,
  )
}

test unbounded_range_cannot_claim() fail {
  let tx = Transaction {
    ..placeholder,
    reference_inputs: [settings_input(False)],
    extra_signatories: [alice],
    validity_range: interval.everything,
  }
  vesting.spend(
    settings_policy,
    settings_name,
    position(),
    Claim,
    mock_output_reference(0),
    tx,
  )
}

test no_datum_fails() fail {
  vesting.spend(
    settings_policy,
    settings_name,
    None,
    Claim,
    mock_output_reference(0),
    tx_at(alice, unlock, unlock + 100, False),
  )
}
