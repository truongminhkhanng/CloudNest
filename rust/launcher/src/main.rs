#![windows_subsystem = "windows"]

use std::env;
use std::fs::{self, OpenOptions};
use std::io::{self, Write};
use std::path::Path;
use std::process::{self, Command};
use std::time::{SystemTime, UNIX_EPOCH};

const PAYLOAD: &[(&str, &[u8])] = &[
    (
        "cloudnest_catalog.dll",
        include_bytes!(concat!(
            env!("CLOUDNEST_PAYLOAD_DIR"),
            "/cloudnest_catalog.dll"
        )),
    ),
    (
        "CloudNest.exe",
        include_bytes!(concat!(env!("CLOUDNEST_PAYLOAD_DIR"), "/CloudNest.exe")),
    ),
    (
        "cloudnest-engine.exe",
        include_bytes!(concat!(
            env!("CLOUDNEST_PAYLOAD_DIR"),
            "/cloudnest-engine.exe"
        )),
    ),
    (
        "LICENSE-cgofuse.txt",
        include_bytes!(concat!(
            env!("CLOUDNEST_PAYLOAD_DIR"),
            "/LICENSE-cgofuse.txt"
        )),
    ),
];

fn unpack(folder: &Path, name: &str, bytes: &[u8]) -> io::Result<()> {
    let target = folder.join(name);
    if target
        .metadata()
        .is_ok_and(|m| m.is_file() && m.len() == bytes.len() as u64)
    {
        return Ok(());
    }
    let nonce = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .unwrap_or_default()
        .as_nanos();
    let temp = folder.join(format!(".{name}-{}-{nonce}.tmp", process::id()));
    let mut file = OpenOptions::new()
        .create_new(true)
        .write(true)
        .open(&temp)?;
    let written = file.write_all(bytes);
    drop(file);
    let result = written
        .and_then(|()| fs::rename(&temp, &target))
        .or_else(|err| {
            if target
                .metadata()
                .is_ok_and(|m| m.is_file() && m.len() == bytes.len() as u64)
            {
                Ok(())
            } else {
                Err(err)
            }
        });
    if temp.exists() {
        let _ = fs::remove_file(&temp);
    }
    result
}

fn launch(check: bool) -> io::Result<i32> {
    let base = env::var_os("LOCALAPPDATA").ok_or_else(|| io::Error::other("LOCALAPPDATA"))?;
    let folder = Path::new(&base)
        .join("CloudNest Unified/app")
        .join(env!("CLOUDNEST_BUNDLE_ID"));
    fs::create_dir_all(&folder)?;
    for (name, bytes) in PAYLOAD {
        unpack(&folder, name, bytes)?;
    }
    let mut cmd = Command::new(folder.join("CloudNest.exe"));
    cmd.current_dir(&folder);
    if check {
        Ok(cmd.arg("--check-ui").status()?.code().unwrap_or(1))
    } else {
        cmd.spawn()?;
        Ok(0)
    }
}

#[cfg(windows)]
fn show_error() {
    #[link(name = "user32")]
    unsafe extern "system" {
        fn MessageBoxW(
            window: *mut std::ffi::c_void,
            text: *const u16,
            caption: *const u16,
            flags: u32,
        ) -> i32;
    }
    let caption: Vec<u16> = "CloudNest Drive\0".encode_utf16().collect();
    let message: Vec<u16> = "Không mở được CloudNest. Hãy kiểm tra dung lượng ổ đĩa và quyền ghi vào thư mục ứng dụng rồi thử lại.\0".encode_utf16().collect();
    // Both buffers are NUL-terminated and remain alive until the modal dialog returns.
    unsafe {
        MessageBoxW(
            std::ptr::null_mut(),
            message.as_ptr(),
            caption.as_ptr(),
            0x10,
        );
    }
}

fn main() {
    let check = env::args_os()
        .skip(1)
        .eq([std::ffi::OsString::from("--check-ui")]);
    let code = launch(check).unwrap_or_else(|_| {
        #[cfg(windows)]
        if !check {
            show_error();
        }
        1
    });
    process::exit(code);
}
