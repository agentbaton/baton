-- osascript dh.applescript dump | menu <substr>... | button <substr>... | xy <x> <y> | key <keycode>
-- Drives Device Hub (Xcode 27's Simulator) through System Events.
on findProc()
	tell application "System Events"
		if exists process "Device Hub" then return process "Device Hub"
		if exists process "DeviceHub" then return process "DeviceHub"
	end tell
	error "no Device Hub process"
end findProc

on safeText(v)
	try
		if v is missing value then return ""
		return v as text
	on error
		return ""
	end try
end safeText

on run argv
	set mode to item 1 of argv
	set p to my findProc()
	tell application "System Events"
		set frontmost of p to true
		delay 0.5
		if mode is "dump" then
			set out to "UI elements enabled=" & (UI elements enabled) & linefeed
			repeat with q in (every process whose background only is false)
				set out to out & "PROC " & name of q & " | " & my safeText(bundle identifier of q) & linefeed
			end repeat
			set out to out & "USING " & name of p & linefeed
			try
			repeat with m in menu bar items of menu bar 1 of p
				set out to out & "MENU " & my safeText(name of m) & linefeed
				try
					repeat with i in menu items of menu 1 of m
						set out to out & "   " & my safeText(name of i) & " | enabled=" & my safeText(enabled of i) & linefeed
						try
							repeat with j in menu items of menu 1 of i
								set out to out & "      " & my safeText(name of j) & linefeed
							end repeat
						end try
					end repeat
				end try
			end repeat
			on error er
				set out to out & "MENUERR " & er & linefeed
			end try
			set out to out & "WINDOWS " & (count of windows of p) & linefeed
			try
			repeat with e in (entire contents of window 1 of p)
				try
					set out to out & "  " & my safeText(class of e) & " | " & my safeText(name of e) & " | " & my safeText(description of e) & " | " & my safeText(help of e) & " | " & my safeText(position of e) & " | " & my safeText(size of e) & linefeed
				end try
			end repeat
			on error er
				set out to out & "WINERR " & er & linefeed
			end try
			return out
		else if mode is "menu" then
			repeat with k from 2 to count of argv
				set s to item k of argv
				repeat with mn in {"Device", "Controls", "View"}
					try
						set m to menu bar item (mn as text) of menu bar 1 of p
						repeat with i in menu items of menu 1 of m
							set n to my safeText(name of i)
							if n contains s then
								click i
								return "clicked " & mn & " > " & n
							end if
							try
								repeat with j in menu items of menu 1 of i
									set n2 to my safeText(name of j)
									if n2 contains s then
										click i
										delay 0.3
										click j
										return "clicked " & mn & " > " & n & " > " & n2
									end if
								end repeat
							end try
						end repeat
					end try
				end repeat
			end repeat
			return "NOMATCH"
		else if mode is "button" then
			set els to entire contents of window 1 of p
			repeat with k from 2 to count of argv
				set s to item k of argv
				repeat with e in els
					try
						if my safeText(class of e) contains "button" then
							set t to my safeText(name of e) & "|" & my safeText(description of e) & "|" & my safeText(help of e)
							if t contains s then
								click e
								return "clicked button " & t
							end if
						end if
					end try
				end repeat
			end repeat
			return "NOMATCH"
		else if mode is "xy" then
			click at {(item 2 of argv) as integer, (item 3 of argv) as integer}
			return "clicked xy"
		else if mode is "key" then
			key code ((item 2 of argv) as integer) using command down
			return "key cmd+" & item 2 of argv
		end if
	end tell
end run
