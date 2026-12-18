// RSS cost of N vuser Lua VMs: sgrinder new_vm vs bare Lua variants.
use std::sync::Arc;
use sgrinder_engine::{script, stats::Recorder};
fn rss_mb() -> f64 {
    let s = std::fs::read_to_string("/proc/self/statm").unwrap();
    s.split_whitespace().nth(1).unwrap().parse::<f64>().unwrap() * 4096.0 / 1048576.0
}
fn main() {
    let n = 10000;
    let mode = std::env::var("MODE").unwrap_or("sgrinder".into());
    let src = std::fs::read_to_string(std::env::args().nth(1).unwrap()).unwrap();
    let opts = script::read_options(&src, "s").unwrap();
    let shared = Arc::new(script::Shared::new(Arc::new(Recorder::new(16)), &opts).unwrap());
    let r0 = rss_mb();
    let mut keep_vm = vec![]; let mut keep_lua = vec![]; let mut used = 0usize;
    for i in 0..n {
        match mode.as_str() {
            "sgrinder" => { let vm = script::new_vm(&src, "s", shared.clone(), i).unwrap(); used += vm.lua.used_memory(); keep_vm.push(vm); }
            "bare" => { let l = mlua::Lua::new(); used += l.used_memory(); keep_lua.push(l); }
            "nolibs" => { let l = mlua::Lua::new_with(mlua::StdLib::NONE, mlua::LuaOptions::default()).unwrap(); used += l.used_memory(); keep_lua.push(l); }
            "minlibs" => { let l = mlua::Lua::new_with(mlua::StdLib::STRING | mlua::StdLib::TABLE | mlua::StdLib::MATH, mlua::LuaOptions::default()).unwrap(); used += l.used_memory(); keep_lua.push(l); }
            _ => panic!(),
        }
    }
    println!("{mode}: RSS +{:.0} MB for {n} VMs = {:.1} KB/VM; Lua heap {:.1} KB/VM", rss_mb() - r0, (rss_mb() - r0) * 1024.0 / n as f64, used as f64 / 1024.0 / n as f64);
}
