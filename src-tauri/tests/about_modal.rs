#[cfg(target_os = "macos")]
#[path = "../src/about.rs"]
mod about;
#[cfg(target_os = "macos")]
#[allow(dead_code)]
#[path = "../src/app_window.rs"]
mod app_window;

#[cfg(target_os = "macos")]
fn main() {
    use std::{
        io::{BufRead, BufReader},
        path::Path,
        process::{Command, Stdio},
        sync::{
            atomic::{AtomicUsize, Ordering},
            mpsc, Arc, Mutex,
        },
        thread,
        time::{Duration, Instant},
    };
    use tauri::{Manager, WebviewWindow, WindowEvent};

    const TIMEOUT: Duration = Duration::from_secs(15);

    fn evaluate(window: &WebviewWindow, script: &str) -> Result<serde_json::Value, String> {
        let (tx, rx) = mpsc::channel();
        window
            .eval_with_callback(script, move |value| {
                let _ = tx.send(value);
            })
            .map_err(|error| error.to_string())?;
        let value = rx
            .recv_timeout(Duration::from_secs(3))
            .map_err(|error| error.to_string())?;
        serde_json::from_str(&value).map_err(|error| error.to_string())
    }
    fn wait_until(description: &str, mut condition: impl FnMut() -> bool) -> Result<(), String> {
        let deadline = Instant::now() + TIMEOUT;
        while Instant::now() < deadline {
            if condition() {
                return Ok(());
            }
            thread::sleep(Duration::from_millis(100));
        }
        Err(format!("Timed out waiting for {description}"))
    }
    fn wait_for(window: &WebviewWindow, script: &str) -> Result<(), String> {
        wait_until(script, || {
            evaluate(window, script).ok() == Some(serde_json::json!(true))
        })
        .map_err(|error| {
            let state = evaluate(
                window,
                "({route:location.hash, ready:document.readyState,
                   open:document.querySelector('.oj-about-modal')?.open,
                   focus:document.activeElement?.className})",
            );
            format!("{error}, webview={state:?}")
        })
    }
    fn window_state(window: &WebviewWindow) -> String {
        format!(
            "minimized={:?}, visible={:?}, focused={:?}",
            window.is_minimized(),
            window.is_visible(),
            window.is_focused()
        )
    }
    fn about_menu(app: &tauri::AppHandle) -> Result<(), String> {
        app.run_on_main_thread(|| unsafe {
            use objc2::{class, msg_send, runtime::AnyObject};
            let application: *mut AnyObject = msg_send![class!(NSApplication), sharedApplication];
            let menu: *mut AnyObject = msg_send![application, mainMenu];
            let item: *mut AnyObject = msg_send![menu, itemAtIndex: 0_isize];
            let submenu: *mut AnyObject = msg_send![item, submenu];
            let _: () = msg_send![submenu, performActionForItemAtIndex: 0_isize];
        })
        .map_err(|error| error.to_string())
    }
    fn check_reopen(window: &WebviewWindow) -> Result<(), String> {
        window.minimize().map_err(|error| error.to_string())?;
        wait_until("the main window to minimize and lose focus", || {
            window.is_minimized().ok() == Some(true) && window.is_focused().ok() == Some(false)
        })
        .map_err(|error| format!("{error}, {}", window_state(window)))?;

        // Capture focus as the window reopens. Another app can take it again
        // before WebKit reports that the dialog is open.
        let (focused, focus_event) = mpsc::channel();
        window.on_window_event(move |event| {
            if matches!(event, WindowEvent::Focused(true)) {
                let _ = focused.send(());
            }
        });
        about_menu(window.app_handle())?;
        wait_for(
            window,
            "document.querySelector('.oj-about-modal')?.open === true",
        )?;
        focus_event.recv_timeout(TIMEOUT).map_err(|error| {
            format!(
                "No focus event after reopening the main window ({error}), {}",
                window_state(window)
            )
        })?;
        wait_until("the main window to be restored and visible", || {
            window.is_minimized().ok() == Some(false) && window.is_visible().ok() == Some(true)
        })
        .map_err(|error| format!("{error}, {}", window_state(window)))
    }

    let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
    let mut backend = Command::new("node")
        .arg(root.join("tests/fixtures/native-about-server.js"))
        .current_dir(root)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::inherit())
        .spawn()
        .expect("Unable to start isolated About backend");
    let mut line = String::new();
    BufReader::new(backend.stdout.take().unwrap())
        .read_line(&mut line)
        .unwrap();
    let ready: serde_json::Value = serde_json::from_str(&line).unwrap();
    let url = ready["url"].as_str().unwrap().parse().unwrap();
    let outcome = Arc::new(Mutex::new(Err("Native test did not finish".to_string())));
    let final_outcome = outcome.clone();
    let clicks = Arc::new(AtomicUsize::new(0));
    let events = clicks.clone();
    tauri::Builder::default()
        .plugin(app_window::opener_plugin())
        .plugin(tauri_plugin_dialog::init())
        .on_menu_event(move |app, event| {
            if event.id().as_ref() == "pitchary-about" {
                about::handle_event(app, event.id().as_ref()).unwrap();
                events.fetch_add(1, Ordering::SeqCst);
            }
        })
        .setup(move |app| {
            about::install(app.handle())?;
            let main = app_window::main_window_builder(app.handle(), url)?
                .with_webview_configuration(unsafe {
                    use objc2::{class, msg_send, rc::Retained, runtime::AnyObject};
                    let configuration: Retained<_> = msg_send![class!(WKWebViewConfiguration), new];
                    let store: *mut AnyObject = msg_send![class!(WKWebsiteDataStore), nonPersistentDataStore];
                    let _: () = msg_send![&*configuration, setWebsiteDataStore: store];
                    configuration
                }).build()?;
            let handle = app.handle().clone();
            let expected = serde_json::json!({"appName": app.package_info().name, "version": app.package_info().version.to_string()});
            thread::spawn(move || {
                let result = (|| -> Result<(), String> {
                    wait_for(&main, "!!window.pitcharyDesktop && !!document.querySelector('#dialogs')")?;
                    if evaluate(&main, "({appName:window.pitcharyDesktop.appName,version:window.pitcharyDesktop.version})")? != expected {
                        return Err("Document-start metadata differs from native Tauri package info".into());
                    }
                    about_menu(&handle)?;
                    wait_until("the first native About menu event", || clicks.load(Ordering::SeqCst) == 1)?;
                    wait_for(&main, "!document.querySelector('.oj-about-modal')?.open")?;
                    main.eval("fetch('/__native/release', {method:'POST'})").map_err(|e| e.to_string())?;
                    wait_for(&main, "document.querySelector('.oj-about-modal')?.open === true")?;
                    let expected_title = expected["appName"].as_str().unwrap();
                    if evaluate(&main, "document.querySelector('.oj-about-panel-title').textContent")? != serde_json::json!(expected_title) {
                        return Err("About did not display the native application name".into());
                    }
                    wait_for(&main, "document.querySelector('.oj-about-modal [autofocus]') === document.activeElement")?;
                    for _ in 0..5 { about_menu(&handle)?; }
                    wait_until("five more native About menu events", || clicks.load(Ordering::SeqCst) == 6)
                        .map_err(|error| format!("{error}, total received: {}", clicks.load(Ordering::SeqCst)))?;
                    wait_for(&main, "document.querySelectorAll('.oj-about-modal').length === 1 && document.documentElement.dataset.ojTheme === 'light'")?;
                    main.eval("document.querySelector('.oj-about-modal [autofocus]').click(); location.hash = '#/finance-settings'").map_err(|e| e.to_string())?;
                    wait_for(&main, "document.querySelector('.oj-app-settings button') !== null")?;
                    main.eval("document.querySelector('.oj-app-settings button').click()").map_err(|e| e.to_string())?;
                    wait_for(&main, "document.querySelector('.oj-about-modal')?.open === true")?;
                    main.eval("document.querySelector('.oj-about-modal [autofocus]').click()").map_err(|e| e.to_string())?;
                    wait_for(&main, "!document.querySelector('.oj-about-modal')?.open && document.activeElement === document.querySelector('.oj-app-settings button')")?;
                    check_reopen(&main)?;
                    if handle.webview_windows().len() != 1 { return Err("About created a duplicate window".into()); }
                    println!("Native About: real AppKit menu, queued startup request, Tauri metadata, singleton modal, Settings trigger, focus restoration and minimized-window reopening passed.");
                    Ok(())
                })();
                if let Err(error) = &result { eprintln!("Native About test failed: {error}"); }
                *outcome.lock().unwrap() = result;
                handle.exit(0);
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("Unable to initialize the native About test")
        .run_return(|_, _| {});
    drop(backend.stdin.take());
    backend.wait().unwrap();
    if let Err(error) = final_outcome.lock().unwrap().as_ref() {
        panic!("{error}");
    };
}

#[cfg(not(target_os = "macos"))]
fn main() {}
