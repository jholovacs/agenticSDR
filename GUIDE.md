# A beginner’s guide to this receiver

This program listens. It does not transmit. You plug in a USB software-defined radio, tell it what antenna you have, pick a range of frequencies, and it looks for strong signals. When you choose one, it plays the audio. Morse, FT8, JS8, WSPR, Olivia, JTTY, VarAC, Packet/APRS, Ribbit, M17, RDS, and speech are also written out as text. DMR and D-STAR print signaling metadata, not proprietary AMBE voice.

You and an AI share one radio. The web page at http://127.0.0.1:5088, an instruct model you configure, and the tools in Cursor or Antigravity talk to the same session. Only one of them can tune or listen at a time, because a USB radio has one input.

Unfamiliar words are defined under **Words** below. On the page, hover a control’s tip icon for a short reminder of the same idea.

## What you do

1. Start the host. On a Windows MSI install, the **AgenticSdr** service is already running — open **Agentic SDR** from the Start Menu (or http://127.0.0.1:5088). For development, double-click **start** in the project folder, or run `dotnet run --project Host` and open http://127.0.0.1:5088 yourself. Debian packages provide an `agenticsdr` command; macOS zips run `./AgenticSdr.Host` after unzip.
2. Choose the USB radio in the **Radio** list and press **Start radio**. The light beside the title turns green. **Radio details** shows range, sample rate, and versions. **Stop radio** closes it and frees the USB port. **Stop** cancels a scan or the live audio; the radio stays open.
3. Choose **Explore** or **Camp** at the top of the page (see the next section).
4. Enter the antenna, or press **Guess from signals**. Length can be meters or feet. **Vertical** means the wire stands up. **Horizontal** means the wire runs sideways, and **axis toward ° true** is the compass direction one end points. 0° is true north, 90° is east, 180° is south, 270° is west. A guess listens at several spots and takes the strongest part of the dial as the antenna’s natural frequency. The receiver’s own noise at the bottom of the dial, and a broadcast band full of stations, are left out of that choice. A vertical is a quarter of that wave. A horizontal wire would be twice as long. Strength does not show which way the wire points, so a close guess is called vertical and you can correct it.
5. Press **Use this antenna**. Bands the antenna can hear move to the top and are marked **best**. The closest match is selected for you.
6. Confirm the radio hears something with a **known channel** before you learn to scan (next section).
7. In Explore: press **Scan band**. The table fills with strong signals. Press **Analyze** on a row to re-capture that frequency, rank codecs whose envelope fits (±10%), and try a short digi/DV confirmation — the busy modal shows progress, then a recommendation (tune / mode / bandwidth). If the guess changes, the Signals row updates so **Listen** uses it. Or press **Listen**, or type a frequency and mode yourself. Audio starts as soon as samples are demodulated and keeps playing until you press **Stop** — including digimodes (FT8 / JS8 / WSPR tones play immediately while decode waits for the next UTC slot). Morse text updates about once a second. FT8 and JS8 print after each 15 / 30 s turn. WSPR prints after each 120 s even-minute slot. Olivia, JTTY, VarAC, Packet, Ribbit, and M17 print when a decode succeeds.

### Explore vs Camp

**Explore** is the interactive desk: scan a band, click a hit, hear it right away, record audio, download a transcript. The schedule panel is still editable, but it does not take the radio.

**Camp** is the quiet watcher. The radio sits on a schedule entry (or a frequency you camp on explicitly). Live audio stays off until the channel looks active. A **squelch** slider and scrolling **channel history** graph (SNR over time) show how picky that gate is. Squelch applies to **phone and CW** (speaker plus Morse/speech). **Digital** modes (FT8, JS8, Olivia, packet, DMR, and the rest) stay open so decode is not interrupted. While camping you can:

- **Camp** / **Stop camping** / **Clear** an explicit frequency
- Choose whether an explicit camp **stays** or **yields** when a timed schedule entry is due
- **Switch** to the schedule entry that is due, or **Ignore** it and keep the explicit frequency
- Set optional **DMR** filters (color code, timeslot, talkgroup) so only matching frames count as activity

The **Schedule** fold holds timed watches (local start/end, days of week) and one optional “always on when nothing else is due” open entry. Overlapping times are rejected. Entries are saved in `schedule.json` next to the LLM settings (see [README.md](README.md)).

### First listen: Known channels

A new SDR often arrives with a short whip. That whip is a poor match for many amateur bands, but it can still hear strong local services. Under **Scan and listen**, open **Known channels**. You get lists you can expand:

- **NOAA weather** — seven US weather-radio channels (WX1–WX7). These are almost always on the air. Click any one. The page tunes narrow FM and plays the audio. If you hear a clear voice reading the weather, the radio, antenna, speakers, and this program are working.
- **CB** — forty Citizens Band channels near 27 MHz. Channel **9** is the emergency channel; **19** is the highway channel. Mode is AM. You may hear truckers or nothing at all; silence on CB is normal, and is not a failure of the radio.
- **GMRS** — twenty-two General Mobile Radio Service channels near 462 MHz. Mode is narrow FM. Walkie-talkies and neighborhood repeaters use these. Again, a quiet channel is fine.
- **FT8 / JS8 / WSPR / Olivia / JTTY / VarAC** — published digimode dials (for example **10 m · 28.074** for FT8, **20 m · 14.0956** for WSPR, **20 m · 14.105** for VarAC). These are usually too weak to look like a loud peak on a scan. Click a dial to listen — tones play immediately; FT8/JS8 text follows the next 15/30 s UTC slot, WSPR the next even UTC minute. VarAC text is decoded by the bundled MIT **xaramonitor** library (from xara). A quiet dial prints nothing; that is a result, not a failure.

Click a channel once. The frequency and mode fill in, and listening starts. Press **Stop** when you are done. **NOAA check** is a one-button shortcut to WX1 (162.550 MHz) if you only want that quick test.

You need an antenna that can hear the channel’s band. NOAA and GMRS are VHF/UHF and suit a short vertical whip. CB is near 27 MHz; a short whip is weak there, so do not judge the whole radio by a silent CB channel. Direct sampling below 24 MHz needs an HF antenna for other bands; CB itself is just above that line and still uses the tuner on a typical RTL-SDR.

### Selected signal, record, transcript

While a frequency is selected you can change the listen **mode**, set **volume**, and for broadcast FM choose a **Secondary channel**: main stereo multiplex, SCA 67 kHz, or SCA 92 kHz.

**Record** captures the live audio as MP3 in the browser (leave the tab open while recording). **Download Transcript** saves an XML file of the decoded-text pane with UTC timestamps and a source tag (speech, Morse, digimode, RDS, and so on).

### Prompt and model

The **Prompt** box is where you tell the agent what to do, in your own words. “Scan 2 m and tell me what you hear” is a prompt. Enter sends it. Shift+Enter starts a new line. The exchange stays on the page. **Send** gives that prompt to an instruct model that speaks the OpenAI chat protocol. The **endpoint** is a web address ending in `/v1`, such as `https://api.openai.com/v1` or a local server like `http://127.0.0.1:11434/v1`. The **model** is the name that server expects. **List models** asks the endpoint which names it offers. **Save** stores the connection; **Forget key** clears the stored API key. The key is stored only on this computer (see path cascade in [README.md](README.md)) and is sent only to that endpoint. The model can request the same actions as the buttons and as the MCP tools. This program runs the action and hands the result back. **Stop** cancels that work. The model only receives.

## What the radio is doing

A normal radio is built for one kind of signal, such as FM broadcast. A software-defined radio (SDR) is more general. The USB device tunes to a center frequency and hands the computer a stream of numbers called samples. This program does the rest in software: it looks at the spectrum, guesses the kind of signal, and turns that signal into sound or text.

One pass looks like this:

1. **Tune.** The radio centers itself on one frequency.
2. **Read.** It fills a buffer with samples. On the NESDR those samples are unsigned 8-bit I/Q. Other radios, opened through SoapySDR or LimeSuiteNG, arrive as complex floats and are converted to the same shape.
3. **Spectrum.** A Fourier transform shows how much energy sits at each frequency near the center. Peaks that stand well above the noise are kept.
4. **Guess.** Bandwidth, shape, and the band plan suggest a mode: voice, Morse, broadcast FM, digimode dials, and so on.
5. **Listen.** Demodulation keeps only the chosen signal and turns it into audio at about 48 kHz while the radio is still receiving. The page plays that audio immediately (in Explore, or in Camp when the squelch opens). CW is read as Morse from the audio heard so far. USB and LSB audio is checked for Morse too, because a keyed signal is often copied on sideband. FT8 and JS8 are read as text at the end of each 15-second turn; WSPR at the end of each 120-second even-minute slot. Olivia, JTTY, VarAC, Packet, Ribbit, and M17 print when a decode lands. Voice clips can also be transcribed with a small English speech model.

A scan watches the band for at least 15 seconds. Where the band is wider than one snapshot, the radio hops, and each stop lasts at least a few seconds. A conversation is kept when the energy arrives as a burst, a pause, and another burst, or as one transmission that starts and stops. A station that stays on, such as weather radio, is kept when it stands clearly above the noise. Each mode is measured at its own width: Morse a few hundred hertz, sideband voice about 2.7 kHz, AM about 10 kHz, narrow FM about 12.5 kHz, and broadcast FM about 200 kHz. A phone segment is also watched for Morse, because a keyed signal can share that channel with voice. Hops overlap so a signal hiding in the hole at the center of one hop is visible in a neighbor.

Digimodes are different. FT8 and JS8 are many quiet tones just above a published dial; WSPR is a few hertz of 4-FSK near 1500 Hz audio on a 120-second cycle; Olivia and JTTY are narrower MFSK/GFSK windows; VarAC/VARA fills about 500–2300 Hz of USB above its calling dial. After the usual hop search, the scan also probes each digimode dial on that band for that pattern. When the pattern is present, the dial appears in the table labeled **(activity)** with a modest confidence (about 30–50%). That means the watering hole looks occupied — not that text will decode. Listen to attempt a decode. You can also open **Known channels** and tune a dial directly.

## The antenna, in plain language

A wire is a comfortable size for some wavelengths and a poor size for others.

- A **vertical** antenna is treated as a quarter-wave: the wire is about one quarter of the wavelength it likes. A 0.75 m vertical likes the FM broadcast band, near 95 MHz.
- A **horizontal** wire is treated as a half-wave: the wire is about half a wavelength. A wire near 66 feet likes 40 meters. It hears best **broadside**, at right angles to the wire. Aimed north, that is east and west.
- **Odd harmonics** (3, 5, and 7 times that frequency) are also listed, with less confidence. A 40 m dipole also reaches 15 m.
- A wire about 15 m or longer can hear strong local AM broadcast stations even though a true AM antenna would be much longer.
- Below 30 MHz the ionosphere scrambles polarization, so vertical versus horizontal matters less. FM broadcast and NOAA are vertical services. A horizontal wire still hears them, more weakly.

The match uses a velocity factor of 0.95, a small allowance because a real wire is electrically a bit longer than its physical length. The length you type is approximate. The program is choosing a band, not cutting a wire.

## Where the ideas live in the code

Start at the type named in parentheses if you want to see the implementation. Each of those types has a comment that says the same thing in fewer words.

| What you see | Where it is decided |
| --- | --- |
| Which USB radio is open | `RadioDevices`, `RtlSdrDevice`, LimeSuiteNG path, `SoapyDevice`, behind `IRadioDevice` |
| Antenna length and direction | `AntennaPlan` |
| Band names, calling frequencies, NOAA, CB, GMRS, DMR, AM, and FM | `Region2BandPlan` (Known channels: `KnownServiceChannels`) |
| The shared radio, scan, and listen | `RadioSession` |
| Explore vs Camp, schedule, squelch | `CampBook`, `CampWatch`, `CampSchedule` |
| Finding peaks | `PeakPicker` and `SpectrumAnalyzer` |
| Guessing the mode | `ModeClassifier` |
| Audio and text | `Demodulator`, `WbfmMux` / `RdsDecoder`, `MorseDecoder`, `Ft8Decoder`, `Js8Decoder`, `WsprDecoder`, `OliviaDecoder`, `JttyDecoder`, `XaraMonitor`, `M17Reader`, `DmrReader`, `DstarReader`, `PacketDecoder`, `RibbitDecoder`, `SpeechDecoder` |
| Signal Analyze | `IModeAnalyzer` / `ModeAnalyzerCatalog` (envelope ±10%, short digi/DV confirmation; not full UTC slots) |
| The page and the AI tools | `WebApi`, `SdrTools`, `InstructAgent` |

`Radio` talks to hardware. `Dsp` is the math and does not know which dongle you own. `Host` is the page, the session, and the AI tools. `Tests` checks the math and, when the NESDR is plugged in, that the radio is not silent.

## Words

### The radio

**SDR.** Software-defined radio. The USB device captures a slice of spectrum, and software decides what to do with it.

**Receive only.** This program never transmits. Transmitting on amateur frequencies requires a license and a radio built to transmit.

**RTL-SDR / NESDR / RTL2832U.** A common inexpensive USB receiver. The NESDR SMArt v5 uses the RTL2832U chip and an R820T2 tuner. It covers roughly 100 kHz to 1.75 GHz. This program talks to it through `rtlsdr.dll` / `librtlsdr`.

**SoapySDR.** A common library that opens many other USB radios (Airspy, HackRF, Pluto, and others) with one programming interface. Install SoapySDR and the module for your radio. This program does not include those vendor libraries.

**LimeSDR.** A LimeSDR-USB is the exception to Soapy: it opens through **LimeSuiteNG**, and only the receive side is started. Soapy’s lime module is not used for that path.

**I/Q samples.** A pair of numbers for each moment in time. Together they describe the radio wave well enough to recover the original signal in software. You can think of them as the two knobs that draw the wave.

**Sample rate.** How many I/Q pairs arrive each second. The NESDR path uses 2.4 million per second. A LimeSDR-USB uses 3.072 million per second so reception does not need the transmit DAC powered. Other radios use the closest practical rate their hardware allows.

**Center frequency.** The frequency in the middle of the slice the radio is capturing right now. Signals just above and just below it are in the same capture.

**Tune.** Move the center frequency.

**Gain.** Amplification inside the radio, in decibels. Too little and weak signals disappear. Too much and strong signals overload the receiver. Automatic gain lets the radio choose.

**PPM.** Parts per million. A small correction when the radio’s clock is slightly fast or slow, which would otherwise make every frequency read a little high or low. Each USB radio keeps its own value (saved under the user config as `radio-corrections.json`). The Radio panel edits it; Host and mode desks share it. **Calibrate** clears the correction briefly, listens for NOAA weather carriers, compares each published frequency to the peak the radio reports, takes a median ppm, saves it for that stick, and applies it on every future tune. `Sdr:Ppm` in appsettings is only the default before a radio has been corrected.

**Direct sampling.** Below 24 MHz the NESDR stops using its VHF tuner and listens through a simpler input on the chip. That can hear HF, but it needs a real HF antenna. A short whip made for 2 m hears little there. The spectrum can also contain a mirror image, a copy of a signal reflected around the center. The page marks those bands **HF**.

**Driver.** The piece of software that actually opens the USB device. `rtlsdr` is built in. `lime` uses LimeSuiteNG. Other names, such as `hackrf` or `airspy`, mean a SoapySDR module.

### Frequencies and bands

**Hz, kHz, MHz.** Hertz is one cycle per second. A kilohertz is a thousand. A megahertz is a million. The page asks for MHz because that is how people say these frequencies out loud. 146.520 MHz is 146,520,000 Hz.

**Band.** A named range of frequencies set aside for a purpose. **2 m** means wavelengths around 2 meters, which is about 144–148 MHz. **40 m** is about 7.0–7.3 MHz. The meter name is the approximate wavelength, not the width of the band.

**ITU region 2.** The Americas. This program’s amateur plan is the United States region 2 plan. Other countries place some band edges differently.

**HF.** High frequency, roughly 3–30 MHz. On this radio it also means “direct sampling, bring an HF antenna.”

**VHF and UHF.** Higher than HF. 2 m and FM broadcast are VHF. 70 cm is UHF. A short whip is reasonable here.

**Calling frequency.** A spot where operators listen for each other before moving elsewhere. The source column names these when a signal sits on one.

**AM broadcast.** Ordinary medium-wave broadcast radio in the Americas, 530–1700 kHz. Each station is about 10 kHz wide.

**FM broadcast.** Ordinary FM radio, 88–108 MHz. Each station is about 200 kHz wide, much wider than amateur FM. The mode is WBFM. When a 19 kHz stereo pilot is present, audio is demodulated as stereo. RDS (station identity such as a US callsign, and sometimes radio text) prints in Decoded text. Some stations also carry SCA secondary audio on 67 or 92 kHz; choose that under **Secondary channel** while listening.

**Known channels.** The expandable list under **Scan and listen** with fixed CB, GMRS, NOAA weather, Marine VHF/HF, ISS downlinks, and published digimode dials. Click a channel to tune and listen without scanning. The same frequencies live in `Region2BandPlan` and are served by `/api/channels`.

**NOAA weather.** Seven US weather-radio channels from 162.400 to 162.550 MHz. They use narrow FM. The channels are named WX1 through WX7. They appear under **Known channels** and as the **noaa** band for scanning. **NOAA check** tunes WX1.

**Marine.** Marine VHF (NBFM) channels such as **16** distress/calling (156.800 MHz), recreational and port channels, and USCG liaison (22A). The **marine** band can also be scanned. HF maritime distress/safety calling (USB) is listed in the same Known-channels group (2182, 4125, 6215, 8291, 12290, 16420 kHz). Receive only.

**ISS.** ARISS downlinks under **Known channels**: 2 m voice (145.800 MHz NBFM), 2 m APRS (145.825 MHz packet), 70 cm crossband repeater downlink (437.800 MHz NBFM), and 70 cm UHF APRS (437.550 MHz packet). While listening, a baseband Doppler AFC (±5 kHz on 2 m, ±12 kHz on 70 cm) recenters the LEO shift so FM voice and AFSK stay in the demodulator passband. Receive only; the published dial is the listing, not a prediction of when the station is overhead.

**CB.** Citizens Band. Forty channels from 26.965 to 27.405 MHz. This program receives them as AM. Channel 9 is the emergency channel and channel 19 is the highway channel. All forty are under **Known channels**. This program only receives. The band is listed when the open radio can tune near 27 MHz.

**GMRS.** General Mobile Radio Service. Narrow FM channels near 462 MHz (channels 1–22 on the page). Repeaters also have inputs 5 MHz higher, near 467 MHz; those inputs are not listed in **Known channels**, but a scan of the **gmrs** band can still find them. This program only receives. The band is listed when the radio can tune there.

**DMR.** Digital Mobile Radio on parts of 2 m (145.2–145.5 MHz) and 70 cm (440–450 MHz). A scan keeps a hit only when a published framing word is present. The proprietary voice codec is not decoded. Listening can still show **signaling** in the text pane (color code, timeslot, talkgroup, radio ID / alias when present) and plays the digital channel as audio without speech. This program only receives.

**D-STAR.** JARL digital voice (DV) on VHF/UHF. A scan of the DMR band also keeps a hit when D-STAR frame sync or data sync is present. Listening prints radio-header callsigns (MY / UR / RPT1 / RPT2) and slow-data text when decoded. The AMBE voice codec is not decoded; the audio is the digital channel itself.

### The antenna

**Wavelength.** The physical length of one cycle of the radio wave. Higher frequency means a shorter wave. Wavelength in meters is about 300 divided by the frequency in MHz.

**Quarter-wave.** An upright antenna about one quarter of that wavelength. This is the model used for **vertical**.

**Half-wave.** A wire about half a wavelength long. This is the model used for **horizontal**.

**Harmonic.** A whole-number multiple of the frequency the antenna likes best. This program keeps the odd ones: 3, 5, and 7.

**Velocity factor.** Real wire is electrically a little longer than a tape measure says. 0.95 shortens the calculated wavelength to match.

**Polarization.** The direction the wave’s electric field points. A vertical antenna prefers vertical waves. FM broadcast and weather radio are vertical. Below 30 MHz the sky mixes this, so either antenna can hear HF.

**True north.** Geographic north, not magnetic north. The compass bearing you enter is degrees clockwise from true north.

**Broadside.** The directions at right angles to a horizontal wire. A dipole hears and radiates best that way, and poorly off its ends.

### What a scan measures

**Spectrum.** A plot of “how much energy at each frequency.” The scan looks for peaks in that plot.

**SNR.** Signal-to-noise ratio, in decibels. How far the peak stands above the surrounding noise. A larger number is a cleaner signal. The table shows this in the SNR column. In Camp mode the channel-history graph plots live SNR over time and feeds the squelch gate.

**Bandwidth (kHz).** How wide the peak is. A Morse signal is a sliver. An FM broadcast station is a wide hump. The width is the main clue to the mode.

**Confidence (Conf).** How sure the mode guess is, from the shape of the peak and whether it sits where that mode is expected. A high number on the wrong kind of signal is still a guess. Listening is how you check.

**Source.** A label from the band plan: a calling frequency, a band segment, “FM broadcast,” or a NOAA channel. It is not a station name and not a callsign unless you configured a location and a nearby repeater matches.

**DC spike.** A false peak exactly at the center frequency, caused by the receiver, not by a station. The scan ignores a narrow hole in the middle and overlaps hops so a real signal there is seen from the next hop.

**Local spur.** A steady whistle made by the dongle or the computer nearby. Many of them sit on a harmonic of the 14.4 MHz clock (28.8 MHz, 144.0 MHz, and so on). Others slide sideways when the radio retunes, which a real station does not. A carrier that stays on for the whole listen is measured again. If it has no speech, no Morse keying, and no data tone, it is left off the list. A keyed Morse signal, a voice transmission that comes and goes, and an FT8 dial are kept.

**Image.** A mirror copy that direct sampling can create on the other side of the center. Those hits are marked less certain.

### Modes

**Auto.** Measure the signal and guess. On a known digimode dial, auto selects that mode (FT8, JS8, WSPR, Olivia, JTTY, VarAC, and similar). Digimode audio starts right away; text decode still follows the next UTC slot.

**AM.** Amplitude modulation. The loudness of the voice changes the strength of the wave. Used by AM broadcast and CB.

**NBFM.** Narrowband FM. The voice nudges the frequency a few kilohertz. This is the usual mode for amateur repeaters on 2 m and 70 cm, and for NOAA weather. The tuner sits 50 kHz off the station so the dongle's center spike stays outside the voice channel, and a hot gain setting is eased to 12 dB while that station is playing.

**WBFM.** Wideband FM. The station swings about 75 kHz either side of its frequency, so the channel is about 200 kHz wide. This is FM broadcast. A narrow FM decoder cannot hold it. Listen with WBFM. The tuner sits 250 kHz off the station so the dongle's center spike is not on the voice, and a hot gain setting is eased to 12 dB so a strong local station does not overload the 8-bit converter. While that station is playing, the tuner filter narrows so the rest of the band is not poured into the converter. A scan opens the filter again. The listed frequency is the loudest point in the station. The demodulator keeps the full multiplex: stereo L/R when the 19 kHz pilot locks, RDS digital text into the transcript, and optional SCA audio at 67 or 92 kHz via the Secondary channel control.

**USB and LSB.** Upper sideband and lower sideband, the two halves of single-sideband voice. Amateur HF uses LSB below 10 MHz and USB above. The carrier itself is mostly missing, which is why these signals look lopsided in the spectrum.

**CW.** Continuous wave, the on-off carrier used for Morse code. The program plays a tone you can hear and also tries to print the letters.

**FT8.** A digital mode used on amateur bands. Stations take turns in 15-second slots that start at :00, :15, :30, and :45 of each UTC minute. A message is a short line such as a callsign and a grid. The program tunes a known dial frequency, plays the tones immediately, and prints messages after each aligned UTC slot. A quiet channel prints none. That is a result, not a failure. Scans find FT8 by the multi-tone pattern above the dial, not by a single strong peak.

Each decoded FT8 line shows strength and tone pitch beside the compact message, then a plain reading of that message. When a Maidenhead **grid** appears (such as FN42), the reading names the region it covers — for example Boston, Mexico City, or central China. When **CallsignLookup** is on (the default), callsigns are also looked up in the background through free HamDB and HamQTH DXCC tables; a name or DX country may appear beside the call once the cache has it, and decode never waits for the network. Common forms: **CQ** means “calling anyone”; a signed number like **-12** is a signal report in dB; **RR73** acknowledges and ends the contact; **73** means goodbye. DXCC entity data is provided by HamQTH.com.

**JS8.** JS8Call keyboard and directed messages on dials a few kilohertz above FT8. The receiver reads Normal speed (submode A) only: the same USB tone window and 15-second turns as FT8, but JS8's own sync tones and error-correcting code. Heartbeats, CQ calls, directed commands, and Huffman free text print as words with a plain-language line below. Free text packed with JS8's large word dictionary prints common words and shows the rest as `[#number]`.

**Olivia.** MFSK keyboard chat. Calling frequencies use **8/250** (eight tones in 250 Hz) with the tone stack centered **1500 Hz** above the USB dial (for example dial 14.0715 → center 14.0730). QSOs often move to 8/500, 16/500, or 16/1000 / 32/1000; those profiles are also tried. Prefer mode **Olivia** (not plain USB) so the decoder gets a wide USB window and slides a few-second decode over a longer buffer — weak copy can sit below the noise and still print. Text appears when the Walsh blocks look confident.

**WSPR.** Weak-signal propagation beacons on a **120-second** UTC cycle. USB dials (for example **20 m · 14.0956**) carry ~6 Hz of 4-FSK near 1500 Hz audio. Mode **WSPR** waits for the even-minute slot, then prints `CALL GRID dBm` when a Type-1 beacon decodes. Scan marks dial occupancy only — listen to decode.

**JTTY.** Keyboard-style 31.25 baud 4-tone GFSK about 127 Hz wide. The decoder locks symbol timing and prints 7-bit ASCII when the tones are clear. Weak or unsynced audio stays quiet instead of inventing letters.

**VarAC.** Keyboard chat and messaging that rides on the VARA HF modem. This program tunes published VarAC USB dials (for example 14.105 MHz), looks for occupancy on scan, and decodes with the bundled MIT **xaramonitor** library (xara’s passive HF monitor, vendored under `native/xaramonitor`). Rebuild that DLL with Rust if you change it. An external `xara-monitor` binary is only a fallback. VARA is ARQ: a packet either decodes completely or not at all. Occupancy without a full packet prints a short status line, not empty silence.

**Packet (AX.25).** 1200 baud AFSK packet and APRS-style frames. Decoded addresses and payloads print in the text pane when the tones are clean. A **Plain English** pipeline stage rewrites each APRS line so a new operator can see who sent it, which digipeaters already relayed it, and whether it is a position, weather, digipeater beacon, IGate, or telemetry report. Known telemetry is decoded too: Peet Bros Ultimeter `!!` / `$ULTW` hex weather, standard `T#` analog/digital reports, and PARM/UNIT/EQNS/BITS setup messages. The original TNC-2 line stays under `Raw:`. Amateur APRS watering holes (144.390 MHz, ISS 145.825 MHz, 70 cm 445.925 MHz in much of North America) are in the band plan; ISS packet also appears under **Known channels → ISS** with Doppler AFC. Auto and scan treat those dials as Packet even when the peak looks like ordinary NBFM.

**Ribbit (ORI / Rattlegram).** OFDM text messaging over FM or SSB audio (~256 carriers at 6.25 Hz around 1500 Hz). The receiver identifies the OFDM comb and prints occupancy when you listen in Ribbit mode; while on NBFM or Packet it can note a Ribbit-looking signal. Full polar-coded message text still needs the native Ribbit/Rattlegram modem — identification and the decode pipeline are wired today.

**M17.** An open digital voice mode. When `m17voice.dll` is present, framed Codec2 speech is played and callsign / link notes can appear in the text pane. Without that native library, M17 is not decoded.

**Raw.** Wide FM-style discriminator audio without the usual voice band-limit and de-emphasis. Useful when you want to hear the channel “as sampled” rather than as a voice radio.

**DMR.** The mode choice for Digital Mobile Radio. Listening plays the digital signal as audio. Proprietary voice is not decoded; signaling fields may still print when framing is found.

**D-STAR.** The mode choice for D-STAR DV. Listening plays the digital signal as audio and prints callsign / routing fields from the radio header. AMBE speech is not decoded.

**Demodulation.** Undoing the mode: turning I/Q samples into audio, and sometimes into text.

**Morse.** The code of dits and dahs behind CW. The decoded-text pane shows the letters when a clip is CW.

**RDS.** Radio Data System / RBDS on FM broadcast. Weak US carriers often yield a station identity (PI / callsign) before a full program-service name or radio text.

**Speech.** English speech-to-text from a small Whisper model (`models/ggml-tiny.en.bin`), downloaded once when setup runs. It writes what it thinks was said. A noisy channel will be misheard.

## What this program will not do

It will not transmit, follow trunked radio systems, or decrypt anything. The API key goes only to the endpoint you saved. It does not decode proprietary DMR or D-STAR AMBE voice (signaling metadata is allowed). It does not ship EA5HVK’s proprietary VARA binary; VarAC decode uses the MIT xara monitor built into `xaramonitor.dll`. A scan label is a guess from the spectrum and the band plan, except a DMR/D-STAR hit, which requires framing. The text pane fills while you listen for Morse, FT8, JS8, WSPR, Olivia, JTTY, VarAC, Packet, Ribbit OFDM notes, M17 notes, RDS, speech, and DMR/D-STAR signaling. Speech uses a small English model downloaded once into `models/`.
