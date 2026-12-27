//! Subscriptions: the vendors' own command line tools, run in a sandbox.

use agora_types::Vendor;

use crate::Backend;

/// Tools Agora knows how to drive.
pub(crate) const VENDORS: &[Vendor] = &[Vendor::Anthropic, Vendor::Openai, Vendor::Google, Vendor::Meta, Vendor::Xai];

pub(crate) fn backend(_vendor: Vendor) -> Option<Box<dyn Backend>> {
    todo!()
}

/// Commands to paste in a terminal: (install, sign in).
pub(crate) fn commands(_vendor: Vendor) -> (&'static str, &'static str) {
    todo!()
}
