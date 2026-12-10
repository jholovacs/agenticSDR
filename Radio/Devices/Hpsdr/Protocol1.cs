using System.Buffers.Binary;
using System.Net;
using System.Net.NetworkInformation;

namespace AgenticSdr.Radio.Hpsdr;

/// <summary>
/// openHPSDR Protocol 1 (Metis) framing: discovery, start/stop, EP2 command frames, and EP6 I/Q unpack.
/// Covers Hermes Lite 2 and radios that advertise as Hermes Lite on the LAN (including RadioBerry radioberryd).
/// </summary>
public static class Protocol1
{
    public const int Port = 1024;
    public const int MetisFrameBytes = 1032;
    public const int UsbFrameBytes = 512;
    public const int DiscoveryTimeoutMs = 400;
    public const int SamplesPerUsbFrame = 63; // 504 / (6*1 + 2) for one DDC
    public const int SamplesPerMetisFrame = SamplesPerUsbFrame * 2;

    /// <summary>
    /// Digital gain after 24-bit unpack. HL2/RadioBerry HF noise is a small fraction of full scale;
    /// without this, demod and the page AGC stay near silence even with squelch open.
    /// </summary>
    public const float IqAmplitude = 256f;

    public static readonly double[] SampleRatesHz = [48_000, 96_000, 192_000, 384_000];

    public static byte[] BuildDiscoveryPacket()
    {
        var packet = new byte[63];
        packet[0] = 0xEF;
        packet[1] = 0xFE;
        packet[2] = 0x02;
        return packet;
    }

    public static byte[] BuildStartPacket() => BuildStartStop(start: true);

    public static byte[] BuildStopPacket() => BuildStartStop(start: false);

    private static byte[] BuildStartStop(bool start)
    {
        var packet = new byte[64];
        packet[0] = 0xEF;
        packet[1] = 0xFE;
        packet[2] = 0x04;
        packet[3] = start ? (byte)0x01 : (byte)0x00;
        return packet;
    }

    /// <summary>
    /// Parse a discovery reply. Layout: EF FE, status, MAC[6], code version, board id.
    /// </summary>
    public static bool TryParseDiscovery(ReadOnlySpan<byte> packet, IPEndPoint remote, out DiscoveryInfo info)
    {
        info = default;
        if (packet.Length < 11)
            return false;
        if (packet[0] != 0xEF || packet[1] != 0xFE)
            return false;
        // Status 0x02 = ready / not already streaming; 0x03 = already in use. Both are still a radio.
        byte status = packet[2];
        if (status is not (0x02 or 0x03))
            return false;

        var mac = new PhysicalAddress(packet.Slice(3, 6).ToArray());
        byte codeVersion = packet[9];
        byte boardId = packet[10];
        string boardName = BoardName(boardId);
        info = new DiscoveryInfo(remote.Address, mac, codeVersion, boardId, boardName, status == 0x03);
        return true;
    }

    public static string BoardName(byte boardId) => boardId switch
    {
        0x01 => "Metis",
        0x02 => "Hermes",
        0x03 => "Griffin",
        0x04 => "Angelina",
        0x05 => "Orion",
        0x06 => "Hermes Lite",
        0x07 => "Hermes Lite",
        0x09 => "Orion MkII",
        0x0A => "Anan-10E",
        _ => $"HPSDR board 0x{boardId:X2}"
    };

    public static int SampleRateCode(double sampleRateHz)
    {
        double nearest = SampleRatesHz.MinBy(rate => Math.Abs(rate - sampleRateHz));
        return nearest switch
        {
            48_000 => 0,
            96_000 => 1,
            192_000 => 2,
            _ => 3
        };
    }

    public static double SnapSampleRate(double preferredHz)
    {
        // Prefer the catalog chooser (384 kHz when the ask is the usual 2.4 MS/s).
        // If the caller already named a Protocol 1 rate, land on the nearest discrete value.
        if (preferredHz > 0 && preferredHz <= 384_000)
            return SampleRatesHz.MinBy(rate => Math.Abs(rate - preferredHz));
        return SdrRates.Choose(SampleRatesHz, []);
    }

    /// <summary>
    /// Map a gain in dB (or a raw 0–60 index) to the HL2 AD9866 LNA code with bit 6 set for the full −12…+48 dB range.
    /// </summary>
    public static byte LnaCode(double? gainDb)
    {
        // HL2 AD9866: 0 = −12 dB … 60 = +48 dB. Map host dB (RTL-style ~0…50) into that range.
        int index;
        if (gainDb is null)
            index = 40;
        else
            index = (int)Math.Clamp(Math.Round(gainDb.Value + 12.0), 0, 60);

        return (byte)(0x40 | (index & 0x3F));
    }

    public static void WriteFrequencyBe(Span<byte> c1c4, uint frequencyHz)
    {
        BinaryPrimitives.WriteUInt32BigEndian(c1c4, frequencyHz);
    }

    /// <summary>
    /// Fill one 1032-byte Metis EP2 frame with two USB C&amp;C sub-frames (TX I/Q left zero).
    /// <paramref name="slot"/> advances by two on return (one per USB half).
    /// </summary>
    public static void BuildEp2Frame(
        Span<byte> frame,
        uint sequence,
        ref int slot,
        uint rxFrequencyHz,
        int sampleRateCode,
        byte lnaCode)
    {
        if (frame.Length < MetisFrameBytes)
            throw new ArgumentException("EP2 frame must be at least 1032 bytes.", nameof(frame));

        frame.Clear();
        frame[0] = 0xEF;
        frame[1] = 0xFE;
        frame[2] = 0x01;
        frame[3] = 0x02;
        BinaryPrimitives.WriteUInt32BigEndian(frame.Slice(4, 4), sequence);

        WriteUsbCommand(frame.Slice(8, UsbFrameBytes), ref slot, rxFrequencyHz, sampleRateCode, lnaCode);
        WriteUsbCommand(frame.Slice(8 + UsbFrameBytes, UsbFrameBytes), ref slot, rxFrequencyHz, sampleRateCode, lnaCode);
    }

    private static void WriteUsbCommand(
        Span<byte> usb,
        ref int slot,
        uint rxFrequencyHz,
        int sampleRateCode,
        byte lnaCode)
    {
        usb[0] = 0x7F;
        usb[1] = 0x7F;
        usb[2] = 0x7F;

        // Four rotating slots keep sample rate, TX/RX tune, and HL2 LNA refreshed.
        int which = slot % 4;
        slot++;

        Span<byte> c = usb.Slice(3, 5);
        c.Clear();
        switch (which)
        {
            case 0: // general: sample rate + one DDC + duplex
                c[0] = 0x00;
                c[1] = (byte)(sampleRateCode & 0x03);
                c[4] = 0x04; // duplex, nddc-1 = 0
                break;
            case 1: // TX VFO
                c[0] = 0x02;
                WriteFrequencyBe(c.Slice(1, 4), rxFrequencyHz);
                break;
            case 2: // RX1 / DDC0
                c[0] = 0x04;
                WriteFrequencyBe(c.Slice(1, 4), rxFrequencyHz);
                break;
            default: // HL2 addr 0x0a (C0 = 0x14): LNA with bit 6 = direct AD9866
                c[0] = 0x14;
                c[4] = lnaCode;
                break;
        }
    }

    /// <summary>
    /// Unpack one Metis EP6 frame into interleaved complex float I/Q samples.
    /// Returns the number of complex samples written (I/Q pairs).
    /// </summary>
    public static int UnpackEp6ToCf32(ReadOnlySpan<byte> frame, Span<float> destination)
    {
        if (frame.Length < MetisFrameBytes)
            return 0;
        if (frame[0] != 0xEF || frame[1] != 0xFE || frame[3] != 0x06)
            return 0;

        int written = 0;
        written += UnpackUsbIq(frame.Slice(8, UsbFrameBytes), destination);
        written += UnpackUsbIq(frame.Slice(8 + UsbFrameBytes, UsbFrameBytes), destination.Slice(written * 2));
        return written;
    }

    private static int UnpackUsbIq(ReadOnlySpan<byte> usb, Span<float> destination)
    {
        if (usb.Length < 8 || usb[0] != 0x7F || usb[1] != 0x7F || usb[2] != 0x7F)
            return 0;

        ReadOnlySpan<byte> samples = usb.Slice(8); // 504 bytes
        int pairs = Math.Min(SamplesPerUsbFrame, destination.Length / 2);
        int offset = 0;
        for (int i = 0; i < pairs; i++)
        {
            destination[i * 2] = Be24ToFloat(samples, offset) * IqAmplitude;
            destination[i * 2 + 1] = Be24ToFloat(samples, offset + 3) * IqAmplitude;
            offset += 8; // I(3) + Q(3) + mic(2)
        }
        return pairs;
    }

    /// <summary>
    /// Convert a 24-bit big-endian two's-complement sample to a float in roughly ±1,
    /// matching Thetis: sign-extend via &lt;&lt;8 then scale by 1/2^31.
    /// </summary>
    public static float Be24ToFloat(ReadOnlySpan<byte> data, int offset)
    {
        int raw = (data[offset] << 24) | (data[offset + 1] << 16) | (data[offset + 2] << 8);
        return raw * (1.0f / 2147483648.0f);
    }

    public static string FormatMac(PhysicalAddress mac)
    {
        byte[] bytes = mac.GetAddressBytes();
        return string.Join(':', bytes.Select(b => b.ToString("x2")));
    }
}

/// <summary>One radio found by Protocol 1 UDP discovery on port 1024.</summary>
public readonly record struct DiscoveryInfo(
    IPAddress Address,
    PhysicalAddress Mac,
    byte CodeVersion,
    byte BoardId,
    string BoardName,
    bool Busy);
