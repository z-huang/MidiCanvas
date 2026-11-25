#!/bin/sh
# Regenerates the tiny audio fixtures used by test/audio/*.test.ts.
# Usage: sh test/fixtures/audio/generate.sh   (needs ffmpeg; FFMPEG=/path/to/ffmpeg to override)
# Every file is a short sine (440 Hz at 8 kHz, 1 kHz for the 44.1/48 kHz codecs) so they stay a few KB.
set -eu
cd "$(dirname "$0")"
FF="${FFMPEG:-ffmpeg}"
ff() { "$FF" -hide_banner -loglevel error -y "$@"; }
SINE8K="sine=frequency=440:sample_rate=8000:duration=0.25"

# WAV: one per sample format; -bitexact keeps ffmpeg from adding a LIST/INFO chunk
ff -f lavfi -i "$SINE8K" -c:a pcm_u8    -bitexact wav_u8_mono.wav
ff -f lavfi -i "$SINE8K" -ac 2 -c:a pcm_s16le -bitexact wav_s16_stereo.wav
ff -f lavfi -i "$SINE8K" -c:a pcm_s24le -bitexact wav_s24_mono.wav
ff -f lavfi -i "$SINE8K" -c:a pcm_s32le -bitexact wav_s32_mono.wav
ff -f lavfi -i "$SINE8K" -c:a pcm_f32le -bitexact wav_f32_mono.wav
ff -f lavfi -i "$SINE8K" -c:a pcm_f64le -bitexact wav_f64_mono.wav
# a LIST/INFO chunk between "fmt " and "data"
ff -f lavfi -i "$SINE8K" -c:a pcm_s16le -metadata title=fixture -metadata artist=midicanvas wav_list.wav
# 3 channels: written as WAVE_FORMAT_EXTENSIBLE
ff -f lavfi -i "$SINE8K" -filter_complex "[0]asplit=3[a][b][c];[a][b][c]join=inputs=3:channel_layout=2.1" -c:a pcm_s16le -bitexact wav_ext_3ch.wav

# MP3 (1 s, 22.05 kHz mono): CBR with Info + LAME tag, VBR with Xing + TOC, ID3v2 tag in front, no tag at all
SINE22="sine=frequency=1000:sample_rate=22050:duration=1"
ff -f lavfi -i "$SINE22" -c:a libmp3lame -b:a 32k -id3v2_version 0 mp3_cbr.mp3
ff -f lavfi -i "$SINE22" -c:a libmp3lame -q:a 6 -id3v2_version 0 mp3_vbr.mp3
ff -f lavfi -i "$SINE22" -c:a libmp3lame -b:a 32k -id3v2_version 3 -metadata title=fixture mp3_id3.mp3
ff -f lavfi -i "$SINE22" -c:a libmp3lame -b:a 32k -id3v2_version 0 -write_xing 0 mp3_notag.mp3
# 1 s, 44.1 kHz stereo MPEG-1 (stereo side info offset of the Xing tag)
ff -f lavfi -i "sine=frequency=1000:sample_rate=44100:duration=1" -ac 2 -c:a libmp3lame -b:a 32k -id3v2_version 0 mp3_stereo.mp3

# FLAC (fixed 1152-sample blocks)
ff -f lavfi -i "$SINE8K" -c:a flac -frame_size 1152 flac_mono.flac
ff -f lavfi -i "sine=frequency=440:sample_rate=8000:duration=1" -ac 2 -c:a flac -frame_size 1152 flac_stereo.flac

# Ogg: Vorbis (native experimental encoder) and Opus
ff -f lavfi -i "sine=frequency=1000:sample_rate=22050:duration=1" -c:a vorbis -strict -2 -ac 2 ogg_vorbis.ogg
ff -f lavfi -i "sine=frequency=1000:sample_rate=48000:duration=1" -c:a libopus -b:a 16k -ac 1 ogg_opus.opus

# MP4 / M4A: AAC-LC, moov at the end (default) and in front (+faststart); ffmpeg writes an edit list for priming.
# PNS off: noise substitution draws from a decoder-side random state, so a decode from mid-stream differs slightly.
ff -f lavfi -i "sine=frequency=1000:sample_rate=22050:duration=1" -c:a aac -aac_pns 0 -b:a 24k mp4_aac.m4a
ff -f lavfi -i "sine=frequency=1000:sample_rate=22050:duration=1" -c:a aac -aac_pns 0 -b:a 24k -movflags +faststart mp4_aac_faststart.m4a
