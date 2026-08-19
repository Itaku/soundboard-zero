// English (US) locale — base soundboard strings only.
// Add-ons contribute their own strings via SB_API.addStrings('en-US', {...}).
window.SB_LOCALE = {
  code: 'en-US',
  name: 'English (US)',
  strings: {
    // Navigation / topbar
    nav_quick_play:           'Quick Play',
    nav_media:                'Media',
    nav_settings:             'Settings',
    nav_session_start:        'Start Session',
    nav_session_end:          'End Session',
    session_start_title:      'Start tracking which pads you play',
    session_end_title:        'End the session and clear all played marks',

    // Settings menu items
    menu_decks:               'Decks',
    menu_set_ip:              'Set Companion IP',
    menu_webrtc_out:          'WebRTC Output',
    menu_remote:              'Remote Control',
    menu_prefs:               'Preferences',
    menu_addons:              'Add-ons',
    menu_language:            'Language',
    menu_whats_new:           'What’s New',
    menu_export:              'Export Config',
    menu_export_in_progress:  'Exporting…',
    menu_import:              'Import Config',
    menu_import_in_progress:  'Importing…',

    // Shared buttons
    btn_save:                 'Save',
    btn_cancel:               'Cancel',
    btn_clear:                'Clear',
    btn_done:                 'Done',

    // Transport bar
    btn_stop:                 'STOP',
    btn_fade_out:             'FADE OUT',

    // Cell context menu
    ctx_edit:                 'Edit',
    ctx_add_to_queue:         'Add to Queue',
    ctx_clear:                'Clear',
    ctx_add_file:             'Add file',

    // Cell content
    cell_empty:               'empty',
    cell_untitled:            'Untitled',
    cell_unknown:             'Unknown',

    // Queue bar
    queue_up_next:            'Up next:',
    queue_remove_title:       'Remove from queue',
    queue_start_title:        'Start queue',

    // Button properties modal
    modal_btn_props:          'Button Properties',
    modal_add_file:           'Add File',

    // Form fields
    field_name:               'Name',
    field_name_placeholder:   'Button name',
    field_companion:          'Companion',
    field_companion_placeholder: 'e.g. 40/2/5',
    field_companion_hint:     'Format: #/#/#',
    field_audio:              'Audio',
    field_none:               '— None —',
    field_overlay:            'Play over current audio',
    field_overlay_hint:       'Layers on top without stopping what’s already playing.',

    // Decks modal
    decks_title:              'Decks',
    decks_add_category:       '+ Add Category',
    decks_add_deck:           '+ Add Deck',
    deck_badge_cat:           'Cat',
    deck_badge_deck:          'Deck',
    deck_cat_placeholder:     'Category name',
    deck_deck_placeholder:    'Deck name',
    deck_row_handle_title:    'Drag to reorder',
    deck_cols_title:          'Columns',
    deck_rows_title:          'Rows',

    // Companion IP modal
    ip_title:                 'Companion IP',
    ip_label:                 'IP Address',
    ip_placeholder:           'e.g. 192.168.1.100',
    ip_hint:                  'Make sure <strong>HTTP API</strong> is enabled in Companion → Settings → Protocols.',
    ip_vars:                  'Write status to Companion variables',
    ip_vars_hint:             'Keeps these custom variables up to date so a surface button can show what is playing. Create them in Companion → Variables → Custom Variables.',
    cv_current_track:         'Track playing now',
    cv_next_track:            'Next track in the queue',
    cv_elapsed:               'Elapsed on the current track',
    cv_remaining:             'Left on the current track',
    cv_remaining_queue:       'Left in the queue, current track included',
    cv_status:                'stopped / paused / playing',
    cv_tracks_queued:         'Tracks waiting in the queue',
    cv_volume:                'Speaker volume, 0–100',

    // Preferences modal
    prefs_title:              'Preferences',
    prefs_section_display:    'Display',
    prefs_light_mode:         'Light Mode',
    prefs_played_red:         'Turn played songs red',

    // Media library modal
    media_title:              'Media Library',
    media_col_name:           'Name',
    media_col_file:           'File',
    media_add:                '+ Add Audio',
    media_empty:              'No audio files yet. Click “+ Add Audio” to upload.',
    media_delete_title:       'Delete',
    media_delete_confirm:     'This audio is used by {count} button(s). Delete anyway?',

    // Quick Play panel
    qp_empty:                 'No audio in library yet.',
    qp_item_title:            'Click to play · Right-click to add to queue',

    // Lock button
    lock_btn_title:           'Unlock to drag buttons',
    unlock_btn_title:         'Lock (drag mode active)',

    // Export / import
    confirm_import:           'This will replace all media and settings. Continue?',
    confirm_import_bad_zip:   'Could not read zip: {message}',
    confirm_import_bad_format: 'Unrecognised config format.',

    // Toast messages
    toast_decode_error:       'Could not decode “{name}” — try converting it to MP3 or WAV.',

    // Offline / updates
    update_ready:             'A new version is ready.',
    update_reload:            'Reload',
    offline_notice:           '⚠ Offline — playback works, streaming is unavailable',

    // Add-ons modal
    addons_title:             'Add-ons',
    addons_code_placeholder:  'Addon code',
    addons_btn_add:           'Add',
    addons_no_addons:         'No add-ons installed. Enter a code above to add one.',
    addons_already_installed: 'Add-on "{code}" is already installed.',
    addons_install_error:     'Could not install add-on "{code}". Make sure the folder exists at addons/{code}/addon.js.',
    addons_installing:        'Installing {code}…',
    addons_remove:            'Remove',
    addons_remove_confirm:    'Remove the "{name}" add-on?',
    addon_enabled:            'Enabled',
    addon_disabled:           'Disabled',

    // Language modal
    language_title:           'Language',
    language_current:         'Select Language',

    // WebRTC Output modal
    wo_title:                 'WebRTC Output',
    wo_enable:                'Enable audio streaming',
    wo_session:               'Session ID',
    wo_session_placeholder:   'e.g. my-show-1',
    wo_hint_url:              'Listen at: {url}',
    wo_hint_pick:             'Choose a session ID to get a listener link.',
    wo_hint_no_relay:         'No relay available — open the soundboard from its hosted site, or set streamRelay in config.js.',
    wo_status_off:            'Streaming is off.',
    wo_status_connecting:     'Connecting to relay…',
    wo_status_waiting:        'Connected — waiting for listeners…',
    wo_status_listeners:      '{count} listener(s) connected.',
    wo_status_replaced:       'Another device took over this session ID — streaming stopped here.',
    wo_status_arm:            'Audio not armed yet — click anywhere on the page first.',
    wo_session_invalid:       'Session IDs use letters, numbers, hyphens and underscores.',

    // Output volume
    volume_label:             'VOL',
    volume_title:             'Speaker volume — does not affect WebRTC Output',

    // Remote Control
    rc_title:                 'Remote Control',
    rc_enable:                'Enable remote control',
    rc_hint_url:              'Remote at: {url}',
    rc_hint_pick:             'Choose a session ID to get a remote link.',
    rc_qr_caption:            'Scan with a phone camera to open this remote.',
    rc_warning:               'Anyone who knows this session ID can press your buttons — pick a long, hard-to-guess one.',
    rc_status_off:            'Remote control is off.',
    rc_status_connecting:     'Connecting to relay…',
    rc_status_waiting:        'Connected — waiting for a remote…',
    rc_status_remotes:        '{count} remote(s) connected.',

    // What's New modal
    whats_new_title:          'What’s New',
    whats_new_current:        'You’re on version v{version}',
    whats_new_added:          'New',
    whats_new_improved:       'Improved',
    whats_new_fixed:          'Fixed',

    // Guided tour
    menu_tour:                'Guided Tour',
    tour_next:                'Next',
    tour_back:                'Back',
    tour_skip:                'Skip',
    tour_done:                'Done',
    tour_step:                'Step {n} of {total}',
    tour_welcome_title:       'Welcome to Soundboard Zero',
    tour_welcome_body:        'A simple, powerful audio playback and Companion control grid. Here’s a quick tour of the basics.',
    tour_grid_title:          'The Button Grid',
    tour_grid_body:           'Click a button to play its audio or fire its Companion trigger. Right-click for more options.',
    tour_edit_title:          'Set Up a Button',
    tour_edit_body:           'Right-click any button to give it a name, an audio file, and a Companion address like 40/2/5.',
    tour_decks_title:         'Switch Decks',
    tour_decks_body:          'Organize buttons into decks for different scenes or shows, and switch between them here.',
    tour_lock_title:          'Lock / Unlock',
    tour_lock_body:           'Unlock to drag buttons into a new order, then lock again to avoid accidental moves.',
    tour_media_title:         'Media Library',
    tour_media_body:          'Upload and manage your audio files here, then assign them to any button.',
    tour_quick_title:         'Quick Play',
    tour_quick_body:          'Play any file from your library instantly — or right-click it to add it to the queue.',
    tour_now_title:           'Now Playing',
    tour_now_body:            'See the current track and time remaining here, updating in real time.',
    tour_transport_title:     'Transport Controls',
    tour_transport_body:      'STOP halts playback, FADE OUT fades it smoothly, and Pause lets you resume where you left off.',
    tour_queue_title:         'The Queue',
    tour_queue_body:          'Queued items appear here and play in order after the current track finishes.',
    tour_settings_title:      'Settings',
    tour_settings_body:       'Decks, Companion IP, preferences, language, add-ons, and import/export all live in here.',
    tour_done_title:          'You’re all set!',
    tour_done_body:           'Start clicking buttons to play audio, or right-click one to set it up. Replay this tour anytime from Settings → Guided Tour.',
  },
};
