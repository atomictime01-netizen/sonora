"""Signal layer: container sniffing, decoding, loudness and the Essentia mel front-end."""

from pathlib import Path

import numpy as np
import pytest

from sonora.audio.io import AudioError, check_extension_and_magic, decode, probe, sniff_container
from sonora.analysis.loudness import analyse_loudness
from sonora.models.essentia_onnx import essentia_mel


def test_sniff_container_families():
    assert sniff_container(b"RIFF\x00\x00\x00\x00WAVEfmt ") == "riff"
    assert sniff_container(b"fLaC" + b"\x00" * 12) == "flac"
    assert sniff_container(b"OggS" + b"\x00" * 12) == "ogg"
    assert sniff_container(b"\x00\x00\x00\x20ftypM4A " + b"\x00" * 4) == "mp4"
    assert sniff_container(b"\xff\xfb\x90\x00" + b"\x00" * 12) == "mpeg"
    assert sniff_container(b"\xff\xf1\x50\x80" + b"\x00" * 12) == "adts"
    assert sniff_container(b"this is plain text") is None


def test_rejects_text_disguised_as_mp3(tmp_path: Path):
    fake = tmp_path / "fake.mp3"
    fake.write_text("definitely not audio, just some text pretending to be an mp3 file")
    with pytest.raises(AudioError):
        check_extension_and_magic(fake, "fake.mp3")


def test_rejects_wrong_extension(groove_wav):
    with pytest.raises(AudioError):
        check_extension_and_magic(groove_wav, "groove.mp3")  # RIFF contents with an .mp3 name


def test_probe_and_decode(groove_wav):
    info = probe(groove_wav)
    assert info.channels == 2 and info.sample_rate == 44100
    assert 13.9 < info.duration < 14.1
    y = decode(groove_wav, 22050, 1)
    assert y.ndim == 1 and abs(len(y) / 22050 - 14.0) < 0.05
    st = decode(groove_wav, 16000, 2)
    assert st.shape[1] == 2


def test_loudness_matches_pyloudnorm(groove_wav):
    pyln = pytest.importorskip("pyloudnorm")
    import soundfile as sf

    data, sr = sf.read(groove_wav)
    reference = pyln.Meter(sr).integrated_loudness(data)
    ours = analyse_loudness(groove_wav, sr, 2, 14.0)
    assert abs(ours["integrated_lufs"] - reference) < 0.3
    assert ours["true_peak_dbtp"] >= ours["sample_peak_dbfs"] - 0.01
    assert ours["stereo"]["is_mono"]  # identical channels


# Mean TensorflowInputMusiCNN bands for Essentia's test file recorded/vignesh.wav
# (copied from Essentia's own unit test, test_tensorflowinputmusicnn.py).
ESSENTIA_EXPECTED = [0.60742337, 0.30574673, 0.45560792, 1.256332, 2.4021673, 3.4365354, 3.619476, 3.0021546, 2.1846066,
                     1.5598421, 1.4810421, 2.2823677, 2.679103, 2.86526, 2.6989846, 2.2553382, 2.219071, 2.3255587, 2.8502884,
                     2.9091403, 2.7634032, 2.4637504, 1.8271459, 1.522163, 1.7100089, 1.8728845, 1.6959977, 1.3508593, 0.9608341,
                     0.9133418, 1.0304681, 1.493988, 1.6636051, 1.4825928, 1.1171728, 0.93050385, 1.2989489, 1.7412357, 1.7828379,
                     1.5357956, 1.0274258, 1.4541839, 1.8527577, 1.8838495, 1.4812496, 1.4385983, 2.1568356, 2.3677773, 1.9438239,
                     1.5913178, 1.8563453, 1.7012404, 1.1431638, 1.0995349, 1.1092283, 0.74655735, 0.6698305, 0.7290597,
                     0.47290954, 0.64479357, 0.7136836, 0.9934933, 1.3321629, 1.1683794, 1.2097421, 1.1075293, 1.0301174,
                     0.9288259, 0.8876033, 0.8086145, 0.9854008, 1.0852002, 1.2092237, 1.2816739, 1.2066866, 0.52382684,
                     0.1494276, 0.08070073, 0.09443883, 0.12541461, 0.11942478, 0.1558171, 0.17869301, 0.36044103, 0.5242918,
                     0.7467586, 0.8322874, 0.7977463, 0.8188014, 0.80939233, 0.74459517, 0.5341967, 0.4339693, 0.33098528,
                     0.10355855, 0.00549104]

VIGNESH = Path(__file__).parent / "data" / "vignesh.wav"


@pytest.mark.skipif(not VIGNESH.exists(), reason="Download https://raw.githubusercontent.com/MTG/essentia-audio/master/recorded/vignesh.wav to tests/data/")
def test_essentia_frontend_matches_reference():
    from sonora.models.essentia_onnx import RESAMPLE_CUTOFF

    y = decode(VIGNESH, 16000, 1, resample_cutoff=RESAMPLE_CUTOFF)
    got = essentia_mel(y).mean(axis=0)
    err = np.abs(got - np.array(ESSENTIA_EXPECTED))
    assert err.mean() < 0.01          # Essentia's own tolerance
    assert err[:89].max() < 0.01      # 89 of 96 bands (up to ~6.2 kHz) match to within 0.004
