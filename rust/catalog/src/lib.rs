//! Folder indices are one-based; zero denotes the root of the drive.
#![deny(unsafe_op_in_unsafe_fn)]

/// Emit each folder after its parent in O(n) time, independent of input order.
#[cfg(any(test, windows, target_arch = "wasm32"))]
fn folder_order(parents: &[u32], output: &mut [u32]) -> Result<(), ()> {
    let mut state = vec![0u8; parents.len()];
    let mut chain = Vec::new();
    let mut written = 0;
    for start in 0..parents.len() {
        let mut next = (start + 1) as u32;
        while next != 0 {
            let index = next as usize - 1;
            match state.get_mut(index) {
                Some(mark @ 0) => *mark = 1,
                Some(2) => break,
                _ => return Err(()),
            }
            chain.push(next);
            next = parents[index];
        }
        while let Some(id) = chain.pop() {
            state[id as usize - 1] = 2;
            output[written] = id;
            written += 1;
        }
    }
    Ok(())
}

/// Propagate the outermost selected folder in a single traversal.
#[cfg(any(test, target_arch = "wasm32"))]
fn group_subtrees(parents: &[u32], labels: &mut [u32]) -> Result<(), ()> {
    let mut order = vec![0; parents.len()];
    folder_order(parents, &mut order)?;
    for id in order {
        let i = id as usize - 1;
        if let Some(parent) = parents[i].checked_sub(1) {
            let inherited = labels[parent as usize];
            if inherited != 0 {
                labels[i] = inherited;
            }
        }
    }
    Ok(())
}

/// Stable counting sort of child indices by directory with dense directory IDs.
#[cfg(any(test, windows, target_arch = "wasm32"))]
fn bucket_order(parents: &[u32], order: &mut [u32]) -> Result<(), ()> {
    let mut starts = vec![0usize; parents.len()];
    for &id in parents {
        *starts.get_mut(id as usize).ok_or(())? += 1;
    }
    let mut next = 0;
    for count in &mut starts {
        let size = *count;
        *count = next;
        next += size;
    }
    for (i, &id) in parents.iter().enumerate() {
        let slot = &mut starts[id as usize];
        order[*slot] = i as u32;
        *slot += 1;
    }
    Ok(())
}

/// Sort one-based folder indices into the caller's output buffer.
///
/// # Safety
/// The caller supplies two disjoint, aligned arrays of `count` u32 values
/// valid for reads and writes respectively throughout this synchronous call.
#[cfg(windows)]
#[unsafe(no_mangle)]
pub unsafe extern "C" fn cloudnest_order_v2(
    input: *const u32,
    output: *mut u32,
    count: u32,
    directory_buckets: u32,
) -> u32 {
    if count == 0 {
        return 1;
    }
    if input.is_null() || output.is_null() {
        return 0;
    }
    // SAFETY: the Windows adapter guarantees the array sizes and holds them live.
    let parents = unsafe { std::slice::from_raw_parts(input, count as usize) };
    let order = unsafe { std::slice::from_raw_parts_mut(output, count as usize) };
    u32::from(
        if directory_buckets == 1 {
            bucket_order(parents, order)
        } else {
            folder_order(parents, order)
        }
        .is_ok(),
    )
}

#[cfg(target_arch = "wasm32")]
mod wasm {
    use std::cell::RefCell;

    thread_local! {
        static WORDS: RefCell<Vec<u32>> = const { RefCell::new(Vec::new()) };
    }

    thread_local! {
        static PATHS: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
        static IDS: RefCell<Vec<u8>> = const { RefCell::new(Vec::new()) };
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn prepare_paths(size: u32) -> u32 {
        PATHS.with_borrow_mut(|buf| {
            if buf
                .try_reserve((size as usize).saturating_sub(buf.len()))
                .is_err()
            {
                return 0;
            }
            buf.resize(size as usize, 0);
            buf.as_mut_ptr() as u32
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn legacy_ids() -> u32 {
        PATHS.with_borrow(|input| {
            IDS.with_borrow_mut(|ids| {
                ids.clear();
                if super::legacy_ids(input, ids).is_err() {
                    return 0;
                }
                ids.as_ptr() as u32
            })
        })
    }

    // The host fills the first half with parent indices and reads the sorted
    // indices from the second half. Access is synchronous for one instance.
    #[unsafe(no_mangle)]
    pub extern "C" fn prepare(count: u32) -> u32 {
        WORDS.with_borrow_mut(|words| {
            let Some(size) = (count as usize).checked_mul(2) else {
                return 0;
            };
            if words.try_reserve(size.saturating_sub(words.len())).is_err() {
                return 0;
            }
            words.resize(size, 0);
            words.as_mut_ptr() as u32
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn buckets() -> u32 {
        WORDS.with_borrow_mut(|words| {
            let half = words.len() / 2;
            let (parents, order) = words.split_at_mut(half);
            u32::from(super::bucket_order(parents, order).is_ok())
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn resolve_groups() -> u32 {
        WORDS.with_borrow_mut(|words| {
            let half = words.len() / 2;
            let (parents, labels) = words.split_at_mut(half);
            u32::from(super::group_subtrees(parents, labels).is_ok())
        })
    }

    #[unsafe(no_mangle)]
    pub extern "C" fn resolve() -> u32 {
        WORDS.with_borrow_mut(|words| {
            let half = words.len() / 2;
            let (parents, order) = words.split_at_mut(half);
            u32::from(super::folder_order(parents, order).is_ok())
        })
    }
}

#[cfg(any(test, target_arch = "wasm32"))]
fn git_blob_id(bytes: &[u8]) -> [u8; 20] {
    use sha1::{Digest, Sha1};
    let mut hash = Sha1::new();
    hash.update(format!("blob {}\0", bytes.len()).as_bytes());
    hash.update(bytes);
    hash.finalize().into()
}

/// Input is a sequence of length-prefixed, case-folded UTF-8 paths.
#[cfg(any(test, target_arch = "wasm32"))]
fn legacy_ids(mut input: &[u8], ids: &mut Vec<u8>) -> Result<(), ()> {
    while !input.is_empty() {
        let (header, rest) = input.split_at_checked(4).ok_or(())?;
        let len = u32::from_le_bytes(header.try_into().map_err(|_| ())?) as usize;
        let (path, remaining) = rest.split_at_checked(len).ok_or(())?;
        ids.extend_from_slice(&git_blob_id(path));
        input = remaining;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn handles_unordered_unicode_named_folders_by_index() {
        let parents = [3, 3, 4, 0, 0];
        let mut order = [0; 5];
        folder_order(&parents, &mut order).unwrap();
        assert_eq!(order, [4, 3, 1, 2, 5]);
    }
    #[test]
    fn rejects_cycles_and_missing_parents() {
        for parents in [[1, 0], [2, 1], [3, 0]] {
            assert!(folder_order(&parents, &mut [0; 2]).is_err());
        }
        assert!(folder_order(&[], &mut []).is_ok());
    }
    #[test]
    fn group_labels_follow_outermost_selected_ancestor() {
        let mut labels = [1, 0, 3, 4, 0];
        group_subtrees(&[3, 1, 0, 0, 4], &mut labels).unwrap();
        assert_eq!(labels, [3, 3, 3, 4, 4]);
    }

    #[test]
    fn groups_directory_entries_without_changing_sibling_order() {
        let mut order = [0; 5];
        bucket_order(&[1, 0, 2, 0, 1], &mut order).unwrap();
        assert_eq!(order, [1, 3, 0, 4, 2]);
        assert!(bucket_order(&[1], &mut [0]).is_err());
    }

    #[test]
    fn rejects_truncated_path_batches() {
        for input in [&[3u8][..], &[2, 0, 0, 0, 65][..]] {
            assert!(legacy_ids(input, &mut Vec::new()).is_err());
        }
    }

    #[test]
    fn deep_tree_uses_no_recursion() {
        let mut parents: Vec<_> = (2..=100_001).collect();
        *parents.last_mut().unwrap() = 0;
        let mut order = vec![0; parents.len()];
        folder_order(&parents, &mut order).unwrap();
        assert_eq!(order[0], 100_000);
    }
}
