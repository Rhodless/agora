//! API keys: the vendors' HTTP APIs, streamed.

use agora_types::Vendor;

use crate::Backend;

pub(crate) fn backend(_vendor: Vendor) -> Box<dyn Backend> {
    todo!()
}

/// Address used when the provider does not set one. `None` for `custom`, which must.
pub(crate) fn default_base_url(_vendor: Vendor) -> Option<&'static str> {
    todo!()
}
