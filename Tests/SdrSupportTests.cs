using System.Net;
using System.Numerics;
using AgenticSdr.Dsp;
using AgenticSdr.Radio;
using AgenticSdr.Radio.Hpsdr;

namespace AgenticSdr.Tests;

/// <summary>Checks sample-rate choice, hop spacing, the radio-family names, and that a missing SoapySDR library does not throw.</summary>
public class SdrSupportTests
{
    [Fact]
    public void Sample_rate_prefers_2_4_megasamples_inside_a_wide_range()
    {
        double rate = SdrRates.Choose([], [new FrequencySpan(2_000_000, 20_000_000)]);
        Assert.Equal(2_400_000, rate);
    }

    [Fact]
    public void Sample_rate_picks_768_kilohertz_from_airspy_hf_rates()
    {
        double rate = SdrRates.Choose([192_000, 384_000, 768_000], []);
        Assert.Equal(768_000, rate);
    }

    [Fact]
    public void Hop_step_stays_1_megahertz_at_the_rtl_rate()
    {
        Assert.Equal(RadioLimits.HopStepHz, RadioLimits.HopStep(2_400_000));
        Assert.Equal(768_000 * 0.4, RadioLimits.HopStep(768_000));
    }

    [Fact]
    public void Catalog_names_published_families()
    {
        Assert.Equal("HackRF", SdrCatalog.DisplayName("hackrf", null));
        Assert.Equal("HackRF One #0", SdrCatalog.DisplayName("hackrf", "HackRF One #0"));
        Assert.Contains("NESDR", SdrCatalog.Find("rtlsdr")!.Radios);
        Assert.Contains(SdrCatalog.Families, family => family.Driver == "airspyhf");
        Assert.Contains(SdrCatalog.Families, family => family.Driver == "sdrplay");
        Assert.Equal("Hermes Lite", SdrCatalog.DisplayName("hermes", null));
        Assert.Contains("RadioBerry", SdrCatalog.Find("hermes")!.Radios);
        Assert.Contains(SdrCatalog.Families, family => family.Driver == "radioberry");
        Assert.Contains("Metis", SdrCatalog.Find("hermes")!.Module);
    }

    [Fact]
    public void Protocol1_parses_hermes_lite_discovery_reply()
    {
        byte[] reply =
        [
            0xEF, 0xFE, 0x02,
            0xAA, 0xBB, 0xCC, 0xDD, 0xEE, 0xFF,
            0x40, 0x06
        ];
        bool ok = Protocol1.TryParseDiscovery(reply, new IPEndPoint(IPAddress.Parse("192.168.1.50"), 1024), out DiscoveryInfo info);
        Assert.True(ok);
        Assert.Equal("192.168.1.50", info.Address.ToString());
        Assert.Equal(0x06, info.BoardId);
        Assert.Equal("Hermes Lite", info.BoardName);
        Assert.Equal("aa:bb:cc:dd:ee:ff", Protocol1.FormatMac(info.Mac));
        Assert.False(info.Busy);
    }

    [Fact]
    public void Protocol1_unpacks_ep6_24bit_iq_to_cf32()
    {
        var frame = new byte[Protocol1.MetisFrameBytes];
        frame[0] = 0xEF;
        frame[1] = 0xFE;
        frame[2] = 0x01;
        frame[3] = 0x06;
        // USB1 sync + C&C
        frame[8] = 0x7F;
        frame[9] = 0x7F;
        frame[10] = 0x7F;
        // First I/Q pair: I = 0x100000 << 8 signed → scale; use 0x40_0000 raw bytes → positive mid-scale-ish
        // bytes at offset 16: I[3] Q[3] mic[2]
        frame[16] = 0x40;
        frame[17] = 0x00;
        frame[18] = 0x00;
        frame[19] = 0xC0;
        frame[20] = 0x00;
        frame[21] = 0x00;
        // USB2 sync so the second half is accepted (zeros for samples)
        frame[520] = 0x7F;
        frame[521] = 0x7F;
        frame[522] = 0x7F;

        var destination = new float[Protocol1.SamplesPerMetisFrame * 2];
        int pairs = Protocol1.UnpackEp6ToCf32(frame, destination);
        Assert.Equal(Protocol1.SamplesPerMetisFrame, pairs);

        float expectedI = Protocol1.Be24ToFloat(frame.AsSpan(16), 0) * Protocol1.IqAmplitude;
        float expectedQ = Protocol1.Be24ToFloat(frame.AsSpan(19), 0) * Protocol1.IqAmplitude;
        Assert.Equal(expectedI, destination[0]);
        Assert.Equal(expectedQ, destination[1]);
        Assert.True(destination[0] > 0);
        Assert.True(destination[1] < 0);
    }

    [Fact]
    public void Protocol1_builds_discovery_and_start_stop_headers()
    {
        byte[] discovery = Protocol1.BuildDiscoveryPacket();
        Assert.Equal(0xEF, discovery[0]);
        Assert.Equal(0xFE, discovery[1]);
        Assert.Equal(0x02, discovery[2]);

        byte[] start = Protocol1.BuildStartPacket();
        Assert.Equal([0xEF, 0xFE, 0x04, 0x01], start.Take(4));
        byte[] stop = Protocol1.BuildStopPacket();
        Assert.Equal([0xEF, 0xFE, 0x04, 0x00], stop.Take(4));
    }

    [Fact]
    public void Demod_at_768_kilohertz_lands_near_48_kilohertz()
    {
        (int first, int second, int audio) = DemodRates.Plan(768_000);
        Assert.Equal(4, first);
        Assert.Equal(4, second);
        Assert.Equal(48_000, audio);

        var iq = new Complex[76_800];
        DemodResult result = Demodulator.Demodulate(iq, RadioMode.Nbfm, inputRate: 768_000, normalize: false);
        Assert.InRange(result.SampleRate, 47_000, 49_000);
        Assert.InRange(result.Audio.Length, 3_000, 5_200);
    }

    [Fact]
    public void Soapy_list_does_not_throw_when_the_library_is_missing()
    {
        IReadOnlyList<RadioDeviceInfo> devices = SoapyDevice.TryList();
        Assert.NotNull(devices);
    }
}
