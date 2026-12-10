using System.Collections.Concurrent;
using System.Globalization;
using System.Net;
using System.Net.NetworkInformation;
using System.Net.Sockets;
using AgenticSdr.Radio.Hpsdr;

namespace AgenticSdr.Radio;

/// <summary>
/// An open Hermes Lite / RadioBerry (and kin) reached over openHPSDR Protocol 1 on UDP port 1024.
/// Receive only: one DDC, complex-float samples.
/// </summary>
public sealed class HermesDevice : IRadioDevice
{
    private const double MinHz = 10_000;
    private const double MaxHz = 38_400_000;

    private readonly UdpClient _udp;
    private readonly IPEndPoint _radio;
    private readonly CancellationTokenSource _cts = new();
    private readonly ConcurrentQueue<float[]> _pending = new();
    private readonly AutoResetEvent _dataReady = new(false);
    private readonly object _control = new();
    private readonly Thread _sender;
    private readonly Thread _receiver;

    private float[]? _partial;
    private int _partialOffset;
    private uint _ep2Sequence;
    private int _ep2Slot;
    private uint _tuneHz;
    private int _sampleRateCode;
    private byte _lnaCode;
    private int _ppm;
    private bool _disposed;

    private HermesDevice(
        UdpClient udp,
        IPEndPoint radio,
        string name,
        string? serial,
        double sampleRateHz,
        double? gainDb,
        int ppm)
    {
        _udp = udp;
        _radio = radio;
        _ppm = ppm;
        _sampleRateCode = Protocol1.SampleRateCode(sampleRateHz);
        _lnaCode = Protocol1.LnaCode(gainDb);
        _tuneHz = (uint)Math.Clamp(7_100_000, MinHz, MaxHz);

        Capabilities = new RadioCapabilities(
            name,
            serial,
            MinHz,
            MaxHz,
            sampleRateHz,
            gainDb,
            ppm,
            DirectSamplingBelow25MHz: false,
            CanTransmit: false);
        SampleRateHz = sampleRateHz;
        CenterFrequencyHz = _tuneHz;

        _sender = new Thread(SendLoop) { IsBackground = true, Name = "hermes-ep2" };
        _receiver = new Thread(ReceiveLoop) { IsBackground = true, Name = "hermes-ep6" };
        _sender.Start();
        _receiver.Start();

        // Stop then start so a leftover session does not leave the radio mute.
        byte[] stop = Protocol1.BuildStopPacket();
        _udp.Send(stop, stop.Length, _radio);
        Thread.Sleep(20);
        byte[] start = Protocol1.BuildStartPacket();
        _udp.Send(start, start.Length, _radio);
    }

    public RadioCapabilities Capabilities { get; private set; }

    public bool DirectSampling => false;

    public double CenterFrequencyHz { get; private set; }

    public double SampleRateHz { get; }

    public SampleEncoding Encoding => SampleEncoding.Cf32;

    public bool CanTransmit => false;

    public int ReadAlignment => 8;

    public static IReadOnlyList<RadioDeviceInfo> TryList()
    {
        try
        {
            return Discover(TimeSpan.FromMilliseconds(Protocol1.DiscoveryTimeoutMs))
                .Select((radio, index) => ToInfo(radio, index))
                .ToList();
        }
        catch (SocketException)
        {
            return [];
        }
        catch (ObjectDisposedException)
        {
            return [];
        }
    }

    public static HermesDevice Open(string args, double preferredRate, double? gainDb, int ppm)
    {
        Dictionary<string, string> map = ParseArgs(args);
        if (!map.TryGetValue("ip", out string? ipText) || !IPAddress.TryParse(ipText, out IPAddress? address))
            throw new RadioException($"Hermes open needs ip=… in '{args}'.");

        double sampleRate = Protocol1.SnapSampleRate(preferredRate);
        var remote = new IPEndPoint(address, Protocol1.Port);
        var udp = new UdpClient(0);
        try
        {
            udp.Client.ReceiveTimeout = 1000;
            string name = map.TryGetValue("name", out string? labeled) && !string.IsNullOrWhiteSpace(labeled)
                ? labeled
                : SdrCatalog.DisplayName("hermes", null);
            string? serial = map.TryGetValue("mac", out string? mac) ? mac : null;
            return new HermesDevice(udp, remote, name, serial, sampleRate, gainDb, ppm);
        }
        catch
        {
            udp.Dispose();
            throw;
        }
    }

    public static RadioReport Inspect(RadioDeviceInfo info, double preferredSampleRateHz, HermesDevice? open = null)
    {
        var facts = new List<RadioFact>();
        RadioText.Identity(facts, info);
        RadioText.Add(facts, "Open arguments", info.OpenArgs);
        RadioText.Add(facts, "Transport", "openHPSDR Protocol 1 (Metis UDP)");
        if (open is not null)
        {
            RadioDevices.AddCapabilities(facts, open.Capabilities);
            RadioText.Add(facts, "Center frequency", RadioText.Hertz(open.CenterFrequencyHz));
        }
        else
        {
            double rate = Protocol1.SnapSampleRate(preferredSampleRateHz);
            RadioText.Add(facts, "Tuning range", RadioText.Range(MinHz, MaxHz));
            RadioText.Add(facts, "Sample rate", RadioText.Hertz(rate) + "/s");
            RadioText.Add(facts, "Transmit", "receive only");
        }
        return new RadioReport(info.Name, facts);
    }

    public void Tune(double frequencyHz)
    {
        double corrected = frequencyHz * (1.0 + _ppm / 1_000_000.0);
        uint hz = (uint)Math.Clamp(Math.Round(corrected), MinHz, MaxHz);
        lock (_control)
        {
            _tuneHz = hz;
            CenterFrequencyHz = frequencyHz;
        }
        DrainPending();
    }

    public void SetGain(double? gainDb)
    {
        byte code = Protocol1.LnaCode(gainDb);
        lock (_control)
        {
            _lnaCode = code;
            Capabilities = Capabilities with { GainDb = gainDb };
        }
    }

    public void SetFrequencyCorrection(int ppm)
    {
        lock (_control)
        {
            _ppm = ppm;
            Capabilities = Capabilities with { Ppm = ppm };
        }
        if (CenterFrequencyHz > 0)
            Tune(CenterFrequencyHz);
    }

    public int Read(byte[] buffer)
    {
        ObjectDisposedException.ThrowIf(_disposed, this);
        if (buffer.Length % ReadAlignment != 0)
            throw new ArgumentException($"Hermes reads must be a multiple of {ReadAlignment} bytes.", nameof(buffer));

        int floatsNeeded = buffer.Length / sizeof(float);
        var floats = new float[floatsNeeded];
        int filled = 0;
        while (filled < floatsNeeded)
        {
            if (_partial is not null && _partialOffset < _partial.Length)
            {
                int take = Math.Min(_partial.Length - _partialOffset, floatsNeeded - filled);
                Array.Copy(_partial, _partialOffset, floats, filled, take);
                _partialOffset += take;
                filled += take;
                if (_partialOffset >= _partial.Length)
                {
                    _partial = null;
                    _partialOffset = 0;
                }
                continue;
            }

            if (!_pending.TryDequeue(out float[]? chunk))
            {
                if (_disposed)
                    break;
                _dataReady.WaitOne(250);
                continue;
            }

            int takeChunk = Math.Min(chunk.Length, floatsNeeded - filled);
            Array.Copy(chunk, 0, floats, filled, takeChunk);
            filled += takeChunk;
            if (takeChunk < chunk.Length)
            {
                _partial = chunk;
                _partialOffset = takeChunk;
            }
        }

        Buffer.BlockCopy(floats, 0, buffer, 0, filled * sizeof(float));
        return filled * sizeof(float);
    }

    public void Dispose()
    {
        if (_disposed)
            return;
        _disposed = true;
        try
        {
            byte[] stop = Protocol1.BuildStopPacket();
            _udp.Send(stop, stop.Length, _radio);
        }
        catch
        {
            // Best-effort stop.
        }

        _cts.Cancel();
        _dataReady.Set();
        try { _sender.Join(500); } catch { /* ignore */ }
        try { _receiver.Join(500); } catch { /* ignore */ }
        _udp.Dispose();
        _cts.Dispose();
        _dataReady.Dispose();
        DrainPending();
    }

    private void SendLoop()
    {
        var frame = new byte[Protocol1.MetisFrameBytes];
        try
        {
            while (!_cts.IsCancellationRequested)
            {
                uint freq;
                int rateCode;
                byte lna;
                lock (_control)
                {
                    freq = _tuneHz;
                    rateCode = _sampleRateCode;
                    lna = _lnaCode;
                }

                Protocol1.BuildEp2Frame(frame, _ep2Sequence++, ref _ep2Slot, freq, rateCode, lna);
                _udp.Send(frame, frame.Length, _radio);

                // Keep EP2 flowing a bit faster than EP6 at 48 kHz; throttle so we do not flood.
                Thread.Sleep(1);
            }
        }
        catch (ObjectDisposedException)
        {
            // Socket closed during dispose.
        }
        catch (SocketException)
        {
            // Radio went away.
        }
    }

    private void ReceiveLoop()
    {
        var remote = new IPEndPoint(IPAddress.Any, 0);
        try
        {
            while (!_cts.IsCancellationRequested)
            {
                byte[] packet;
                try
                {
                    packet = _udp.Receive(ref remote);
                }
                catch (SocketException)
                {
                    if (_cts.IsCancellationRequested)
                        break;
                    continue;
                }

                if (packet.Length < Protocol1.MetisFrameBytes)
                    continue;

                var iq = new float[Protocol1.SamplesPerMetisFrame * 2];
                int pairs = Protocol1.UnpackEp6ToCf32(packet, iq);
                if (pairs <= 0)
                    continue;

                int floats = pairs * 2;
                if (floats < iq.Length)
                    Array.Resize(ref iq, floats);

                _pending.Enqueue(iq);
                _dataReady.Set();

                // Bound memory if the reader is slow.
                while (_pending.Count > 64 && _pending.TryDequeue(out _))
                {
                    // Drop oldest.
                }
            }
        }
        catch (ObjectDisposedException)
        {
            // Socket closed during dispose.
        }
    }

    private void DrainPending()
    {
        while (_pending.TryDequeue(out _))
        {
        }
        _partial = null;
        _partialOffset = 0;
    }

    private static IReadOnlyList<DiscoveryInfo> Discover(TimeSpan timeout)
    {
        var found = new Dictionary<string, DiscoveryInfo>(StringComparer.OrdinalIgnoreCase);
        using var udp = new UdpClient(0);
        udp.EnableBroadcast = true;
        udp.Client.ReceiveTimeout = Math.Max(50, (int)timeout.TotalMilliseconds);

        byte[] probe = Protocol1.BuildDiscoveryPacket();
        foreach (IPAddress broadcast in BroadcastAddresses())
        {
            try
            {
                udp.Send(probe, probe.Length, new IPEndPoint(broadcast, Protocol1.Port));
            }
            catch (SocketException)
            {
                // Skip interfaces that refuse broadcast.
            }
        }

        // Also try limited broadcast.
        try
        {
            udp.Send(probe, probe.Length, new IPEndPoint(IPAddress.Broadcast, Protocol1.Port));
        }
        catch (SocketException)
        {
        }

        DateTime deadline = DateTime.UtcNow + timeout;
        while (DateTime.UtcNow < deadline)
        {
            try
            {
                var remote = new IPEndPoint(IPAddress.Any, 0);
                byte[] packet = udp.Receive(ref remote);
                if (!Protocol1.TryParseDiscovery(packet, remote, out DiscoveryInfo info))
                    continue;
                string key = Protocol1.FormatMac(info.Mac);
                found[key] = info;
            }
            catch (SocketException)
            {
                // Timeout or no more replies this round.
                break;
            }
        }

        return found.Values.ToList();
    }

    private static IEnumerable<IPAddress> BroadcastAddresses()
    {
        foreach (NetworkInterface nic in NetworkInterface.GetAllNetworkInterfaces())
        {
            if (nic.OperationalStatus != OperationalStatus.Up)
                continue;
            if (nic.NetworkInterfaceType is NetworkInterfaceType.Loopback)
                continue;

            foreach (UnicastIPAddressInformation uni in nic.GetIPProperties().UnicastAddresses)
            {
                if (uni.Address.AddressFamily != AddressFamily.InterNetwork)
                    continue;
                if (uni.IPv4Mask is null)
                    continue;
                yield return BroadcastOf(uni.Address, uni.IPv4Mask);
            }
        }
    }

    private static IPAddress BroadcastOf(IPAddress address, IPAddress mask)
    {
        byte[] ip = address.GetAddressBytes();
        byte[] m = mask.GetAddressBytes();
        var broadcast = new byte[4];
        for (int i = 0; i < 4; i++)
            broadcast[i] = (byte)(ip[i] | ~m[i]);
        return new IPAddress(broadcast);
    }

    private static RadioDeviceInfo ToInfo(DiscoveryInfo radio, int index)
    {
        string mac = Protocol1.FormatMac(radio.Mac);
        string name = radio.Busy
            ? $"{radio.BoardName} ({radio.Address}) [busy]"
            : $"{radio.BoardName} ({radio.Address})";
        string openArgs = string.Create(CultureInfo.InvariantCulture,
            $"ip={radio.Address},mac={mac},name={radio.BoardName},ver={radio.CodeVersion},board=0x{radio.BoardId:x2}");
        return new RadioDeviceInfo(
            index,
            name,
            "openHPSDR",
            radio.BoardName,
            mac,
            "hermes",
            index,
            openArgs);
    }

    private static Dictionary<string, string> ParseArgs(string args)
    {
        var map = new Dictionary<string, string>(StringComparer.OrdinalIgnoreCase);
        foreach (string part in args.Split(',', StringSplitOptions.RemoveEmptyEntries | StringSplitOptions.TrimEntries))
        {
            int eq = part.IndexOf('=');
            if (eq <= 0)
                continue;
            map[part[..eq].Trim()] = part[(eq + 1)..].Trim();
        }
        return map;
    }
}
