# Pianosnake Arranger

Live at https://pianosnake.github.io/arranger/

<p>
<img src="images/ipad.jpeg" alt="The arranger on an iPad: the style list, the chord being played, the style's tempo and sections, and STOP" width="74%">
<img src="images/phone.png" alt="The arranger on a phone: the same controls in one column" width="25%">
</p>

A Web MIDI page that plays Yamaha `.sty` and Roland `.stl` / `.sth` accompaniment styles. Connect a MIDI keyboard to this page, play chords on it, and the page plays the selected style through its built-in General MIDI synth. If that sounds really cheesy, then the page can send the parts on separate MIDI channels and you can connect your own soundfont player.

## Features

1. **Learn MIDI controls:** any button can be assigned to a CC, a note or a program change from any MIDI device, so foot switches, pads and knobs can run the arranger. One switch can do three things: a press, a double tap and a hold.
2. **Yamaha and Roland styles,** including odd meters. Upload your own.
3. **Chord detection** below a split point, with chord latch, inversions and slash chords, or tap chords on the screen.
4. **Arranger sections:** intros, mains, fills, break and endings, with sync start ("chord starts style"). The last intro and ending you picked are remembered for each style.
5. **Built-in synth** with a General MIDI SoundFont, or your own `.sf2` (see [Sound](#sound)).
6. **MIDI out:** each part on its own channel, with program change, mute and velocity per part.
7. **Tempo** with + / −, tap tempo, and volume, remembered for each style.
8. **Style library:** folders, search, favorites, your own names and tags for styles (a genre, a country, the keyboard it came from), browsing by folder, tag, meter, tempo or number of main variations, and zip backup, starting with 10 styles.

## Supported styles

- **Yamaha:** `.sty`, `.prs`, `.bcs`, `.sst` (SFF1 and SFF2 styles from the PSR, Tyros and Genos families).
- **Roland:** `.stl` (the EM-2000 / EM-50 / G-800 era, `G8` and `EV` files) and `.sth`.
- **Zip files** of styles, and the arranger's own backups. Files are recognised by their content, not their name.

Some resources for free Yamaha styles: [JJazzLab](https://www.jjazzlab.org/en/resources/), [TodoRitmos](https://todoritmos.com/categoria-producto/yamaha/page/3/?tipo=gratis) or [ArrangerStyles](https://arrangerstyles.com/).

## Sound

**How it sounds depends almost entirely on the SoundFont.** The styles are only notes and settings; the SoundFont
supplies every instrument. The bank that comes with the page (FreeFont, 3 MB) is small so that it loads fast,
and it sounds like it. A better General MIDI bank makes the same style sound like a different arranger.

The built-in synth is [FluidSynth](https://www.fluidsynth.org/) 2.4.6 compiled to WebAssembly, run through
[js-synthesizer](https://github.com/jet2jet/js-synthesizer). To use your own bank: **SETTINGS › OUTPUT ›
SOUND: SOUNDFONT › BANK › CHOOSE…** The bank is kept on the device and loads again next time.

- Only `.sf2` banks work. Convert `.sf3` or `.dls` to `.sf2` with [Polyphone](https://www.polyphone.io/) (free).
- A bank takes about its file size in memory. Banks of several hundred MB may not load on phones and iPads.
- Where to get General MIDI SoundFonts:
  - [GeneralUser GS](https://schristiancollins.com/generaluser.php): about 30 MB, well balanced, a good first upgrade.
  - [Musical Artifacts](https://musical-artifacts.com/): many free banks; search for "sf2" or "general midi".
  - [Polyphone's SoundFont list](https://www.polyphone.io/en/soundfonts).
  - MuseScore. If you have this installed, the sf2 is already on your computer.

**Playing through the built-in synth is easiest.** It needs no other dependency, and the page times every note
itself. With MIDI PORT the timing also depends on the browser's MIDI path and the synth on the other end, which
varies a lot (some iOS Web MIDI apps send notes unevenly). Use MIDI PORT when you want a particular synth: a
hardware module, or a soundfont / sampler app or plugin.

## Best setups

1. **Desktop (best):** Chrome or Edge on a Mac or PC, the keyboard on USB, the built-in synth with a good sound bank.
   For other sounds, MIDI PORT into a DAW or a software synth (on a Mac through the IAC Driver, on Windows through
   [loopMIDI](https://www.tobias-erichsen.de/software/loopmidi.html)).
2. **Android:** Chrome, the keyboard on a USB-OTG adapter or Bluetooth MIDI, the built-in synth. Chrome's menu ›
   **Add to Home screen** installs it as a full-screen app that also works with no internet.
3. **iPhone / iPad:** Safari has no Web MIDI, so open the page in a Web MIDI browser app:
   [MIDI Web](https://midiweb.app/) (it also keeps playing in the background, and can save the page for offline use) or
   [Web MIDI Browser](https://apps.apple.com/us/app/web-midi-browser/id953846217). Use the built-in synth: the
   accompaniment is scheduled ahead, so it plays on time. iOS only starts the page's sound after a tap on the page
   (START counts), and the ring / silent switch can mute it. For other synths in AUM, MIDI Web's AUM plugin sends
   the notes to them on time.

It needs a browser with Web MIDI: desktop Chrome or Edge, Android Chrome, or a Web MIDI browser app on iOS (above).

## Development

The page is plain HTML, CSS and JavaScript modules (ES modules, starting at `ui/app.js`), with no framework. Node
24 (`.nvmrc`: `nvm use` in this folder) runs the local server, the tests and the build, as on GitHub:

```sh
npm install         # once: esbuild (the build) and http-server (the local server)
npm start           # http://localhost:8000, also on the local network (phones, iPads); browsers don't cache, so a
                    # reload always gets the files as they are now
npm test            # the unit tests (tests/ isn't published)
npm run build       # the site as GitHub Pages publishes it, in _site/: the modules bundled into one minified
                    # arranger.min.js for iOS 15 and for apps that save the page for offline use
npm run preview     # the build, served at http://localhost:8001
```

The version shown at the bottom of SETTINGS is `version` in `package.json` on the unbuilt page. The build (and so the
site) keeps its major.minor and puts the number of commits as the patch: 1.0.127, one higher with each commit. Change
major.minor in `package.json` for a bigger step.
