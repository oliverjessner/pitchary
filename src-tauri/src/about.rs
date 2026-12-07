use tauri::{menu::MenuItem, Manager};

const MENU_ID: &str = "pitchary-about";

pub fn install(app: &tauri::AppHandle) -> Result<(), Box<dyn std::error::Error>> {
    let menu = app.menu().ok_or("Application menu unavailable")?;
    let items = menu.items()?;
    let app_menu = items
        .first()
        .and_then(|item| item.as_submenu())
        .ok_or("Application submenu unavailable")?;
    let entries = app_menu.items()?;
    let original = entries
        .first()
        .and_then(|item| item.as_predefined_menuitem())
        .ok_or("Default About menu item unavailable")?;
    let about = MenuItem::with_id(app, MENU_ID, original.text()?, true, None::<&str>)?;
    app_menu.remove_at(0)?;
    app_menu.insert(&about, 0)?;
    Ok(())
}

pub fn handle_event(app: &tauri::AppHandle, id: &str) -> tauri::Result<()> {
    if id != MENU_ID {
        return Ok(());
    }
    let window = app
        .get_webview_window("main")
        .ok_or(tauri::Error::WindowNotFound)?;
    window.unminimize()?;
    window.show()?;
    window.set_focus()?;
    // The document-start bridge queues requests until the shared modal is ready.
    window.eval("window.pitcharyDesktop.requestAbout()")
}
