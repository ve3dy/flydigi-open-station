//! Minimal USB HID Report Descriptor parser for Linux `/sys/class/hidraw/*/device/report_descriptor`.
//! Extracts top-level UsagePage / Usage pairs, numbered vs unnumbered reports, and report lengths.

#[derive(Debug, Clone, Default, PartialEq, Eq)]
pub struct ParsedDescriptor {
    pub usages: Vec<(u16, u16)>,
    pub uses_report_ids: bool,
    pub input_report_ids: Vec<u8>,
    pub output_report_ids: Vec<u8>,
    pub feature_report_ids: Vec<u8>,
    pub max_input_len: usize,
    pub max_output_len: usize,
    pub max_feature_len: usize,
}

impl ParsedDescriptor {
    pub fn has_usage_page(&self, page: u16) -> bool {
        self.usages.iter().any(|&(p, _)| p == page)
    }

    pub fn has_usage(&self, page: u16, usage: u16) -> bool {
        self.usages.iter().any(|&(p, u)| p == page && u == usage)
    }
}

pub fn parse_report_descriptor(desc: &[u8]) -> ParsedDescriptor {
    let mut out = ParsedDescriptor::default();
    let mut usage_page: u16 = 0;
    let mut local_usages: Vec<u16> = Vec::new();
    let mut report_size: usize = 0;
    let mut report_count: usize = 0;
    let mut current_report_id: u8 = 0;
    let mut in_bits = std::collections::HashMap::<u8, usize>::new();
    let mut out_bits = std::collections::HashMap::<u8, usize>::new();
    let mut feat_bits = std::collections::HashMap::<u8, usize>::new();

    let mut i = 0;
    while i < desc.len() {
        let prefix = desc[i];
        i += 1;
        if prefix == 0xFE {
            if i + 2 > desc.len() {
                break;
            }
            let len = desc[i] as usize;
            i = i.saturating_add(2 + len);
            continue;
        }
        let size_code = prefix & 0x03;
        let size = match size_code {
            0 => 0,
            1 => 1,
            2 => 2,
            _ => 4,
        };
        if i + size > desc.len() {
            break;
        }
        let mut val: u32 = 0;
        for b in 0..size {
            val |= (desc[i + b] as u32) << (8 * b);
        }
        i += size;

        let item_type = (prefix >> 2) & 0x03;
        let tag = (prefix >> 4) & 0x0F;

        match (item_type, tag) {
            (1, 0) => usage_page = val as u16,
            (1, 7) => report_size = val as usize,
            (1, 8) => {
                out.uses_report_ids = true;
                current_report_id = val as u8;
            }
            (1, 9) => report_count = val as usize,
            (2, 0) => {
                if size == 4 {
                    out.usages.push(((val >> 16) as u16, (val & 0xFFFF) as u16));
                } else {
                    local_usages.push(val as u16);
                }
            }
            (0, 10) => {
                for u in local_usages.drain(..) {
                    out.usages.push((usage_page, u));
                }
            }
            (0, 8) => {
                *in_bits.entry(current_report_id).or_default() += report_size * report_count;
                if out.uses_report_ids && !out.input_report_ids.contains(&current_report_id) {
                    out.input_report_ids.push(current_report_id);
                }
                local_usages.clear();
            }
            (0, 9) => {
                *out_bits.entry(current_report_id).or_default() += report_size * report_count;
                if out.uses_report_ids && !out.output_report_ids.contains(&current_report_id) {
                    out.output_report_ids.push(current_report_id);
                }
                local_usages.clear();
            }
            (0, 11) => {
                *feat_bits.entry(current_report_id).or_default() += report_size * report_count;
                if out.uses_report_ids && !out.feature_report_ids.contains(&current_report_id) {
                    out.feature_report_ids.push(current_report_id);
                }
                local_usages.clear();
            }
            (0, 12) => local_usages.clear(),
            _ => {}
        }
    }

    let id_overhead = usize::from(out.uses_report_ids);
    out.max_input_len = in_bits
        .values()
        .map(|&bits| bits.div_ceil(8) + id_overhead)
        .max()
        .unwrap_or(0);
    out.max_output_len = out_bits
        .values()
        .map(|&bits| bits.div_ceil(8) + id_overhead)
        .max()
        .unwrap_or(0);
    out.max_feature_len = feat_bits
        .values()
        .map(|&bits| bits.div_ceil(8) + id_overhead)
        .max()
        .unwrap_or(0);

    out
}
