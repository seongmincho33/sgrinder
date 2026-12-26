//! Tools the browser runs on the page the user is looking at: read it, fill in fields,
//! press safe buttons and point at things.
//!
//! The controller only hands these calls to the browser (a `screen` event) and passes the
//! results on to Claude. What may be read, changed or pressed is decided in the web UI
//! (`web/src/shared/screen`): buttons that send traffic, write to the script repository or
//! delete things can only be pointed at. They are not offered over MCP, where there is no page.

use serde_json::{json, Value};

pub fn is_screen_tool(name: &str) -> bool {
    matches!(
        name,
        "read_screen" | "open_page" | "set_fields" | "press" | "point_at" | "undo_changes"
    )
}

pub fn definitions() -> Vec<Value> {
    let Value::Array(tools) = json!([
        {
            "name": "read_screen",
            "description": "Reads the page the user has open right now: the fields, buttons, links, charts and result areas you can change or point at, with their id, label, current value, options and errors. Unsaved edits are included. Call it before using ids you have not just seen, because the user may have changed or undone something. With ids, only those elements are returned, in full (long text such as the script editor is shortened otherwise).",
            "input_schema": {
                "type": "object",
                "properties": {"ids": {"type": "array", "items": {"type": "string"}}}
            }
        },
        {
            "name": "open_page",
            "description": "Opens another page of this app in the user's browser and returns what is on it. If the current page has unsaved edits it fails: ask the user first, then pass discard_edits.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "path": {"type": "string", "description": "For example /tests/new or /tests/1712-3"},
                    "discard_edits": {"type": "boolean", "description": "Only true after the user agreed to lose unsaved edits"}
                },
                "required": ["path"]
            }
        },
        {
            "name": "set_fields",
            "description": "Changes fields on the page in front of the user, in order. Nothing is saved or run. The user sees the old and new values with an Undo button. A field that only appears after another one is set (for example ramp-step after ramp-enabled) can be set in the same call, after it. Returns the changes that were really made, including fields the form adjusted by itself, a change_id, and the fields that failed.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "fields": {
                        "type": "array",
                        "minItems": 1,
                        "items": {
                            "type": "object",
                            "properties": {
                                "id": {"type": "string"},
                                "value": {"type": ["string", "number", "boolean"], "description": "true or false for checkboxes and radio buttons, an option value for selects, an empty string to clear. For the script editor, the full new text"}
                            },
                            "required": ["id", "value"]
                        }
                    }
                },
                "required": ["fields"]
            }
        },
        {
            "name": "undo_changes",
            "description": "Puts the fields changed by one set_fields call back to what they were. Fields the user edited since then are left alone.",
            "input_schema": {
                "type": "object",
                "properties": {"change_id": {"type": "string"}},
                "required": ["change_id"]
            }
        },
        {
            "name": "press",
            "description": "Presses a button or follows a link on the page, then returns the page as it is afterwards. Elements marked person_only (anything that sends load, saves a script or deletes) can't be pressed: point at them instead.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "id": {"type": "string"},
                    "discard_edits": {"type": "boolean", "description": "Only true after the user agreed to lose unsaved edits"}
                },
                "required": ["id"]
            }
        },
        {
            "name": "point_at",
            "description": "Highlights elements on the page with a short note next to each, and scrolls to the first. On a chart, from_secs and to_secs (seconds since the start of the test) mark that part of the time axis, and the result returns the lowest and highest measured value of each series there. The previous highlights are replaced; an empty list clears them. Use at most 4 at a time. Elements on another tab of the page have to be opened first with press.",
            "input_schema": {
                "type": "object",
                "properties": {
                    "items": {
                        "type": "array",
                        "maxItems": 6,
                        "items": {
                            "type": "object",
                            "properties": {
                                "target": {"type": "string", "description": "Element id"},
                                "note": {"type": "string", "description": "One short sentence in the user's language"},
                                "from_secs": {"type": "number"},
                                "to_secs": {"type": "number"}
                            },
                            "required": ["target", "note"]
                        }
                    }
                },
                "required": ["items"]
            }
        }
    ]) else {
        unreachable!()
    };
    tools
}
