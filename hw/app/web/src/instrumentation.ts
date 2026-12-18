// B13 · เริ่มระบบตอน process ของ web เริ่ม: migrate + seed (initDatabase) แล้วเริ่ม Dispatcher (DESIGN.md 1.1)
// import ภายใน block nodejs เท่านั้น — ถ้า return ก่อนด้วย !== bundle ของ edge จะดึง pg มาด้วย (Can't resolve 'fs')
export async function register() {
  if (process.env.NEXT_RUNTIME === "nodejs") {
    const { initDatabase } = await import("./lib/migrate");
    await initDatabase();
    const { startDispatcher } = await import("./lib/dispatcher");
    await startDispatcher();
  }
}
