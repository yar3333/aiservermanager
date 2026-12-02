import "reflect-metadata";
import { NvidiaSmiUsageProbe } from "../nvidiaSmiUsageProbe";
import * as execModule from "../../../helpers/ExecTools";

jest.mock("../../../helpers/ExecTools");

const mockSafeExec = execModule.ExecTools.safeExec as jest.MockedFunction<typeof execModule.ExecTools.safeExec>;

describe("NvidiaSmiUsageProbe", () => {
  let probe: NvidiaSmiUsageProbe;

  beforeEach(() => {
    jest.clearAllMocks();
    probe = new NvidiaSmiUsageProbe();
  });

  describe("isAvailable", () => {
    it("returns true when nvidia-smi responds", async () => {
      mockSafeExec.mockResolvedValue({ stdout: "0\n", stderr: "" });
      expect(await probe.isAvailable()).toBe(true);
    });

    it("returns false when nvidia-smi output is empty", async () => {
      mockSafeExec.mockResolvedValue({ stdout: "", stderr: "not found" });
      expect(await probe.isAvailable()).toBe(false);
    });
  });

  describe("probe", () => {
    it("normalizes the Windows PCI domain so the key matches the detector", async () => {
      // Real Windows output: pci.bus_id has an 8-digit domain ("00000000:").
      // The detector strips it (/^0+:/) → "06:00.0", so the probe key must too.
      mockSafeExec.mockResolvedValue({
        stdout: "0, 99, 61, 10620, 00000000:06:00.0\n",
        stderr: "",
      });

      const usages = await probe.probe([]);

      expect(usages).toEqual([{ key: "06:00.0", usage: 99, temperature: 61, vramUsed: 10 }]);
    });

    it("normalizes the Linux PCI domain (0000:)", async () => {
      mockSafeExec.mockResolvedValue({
        stdout: "0, 42, 55, 2048, 0000:01:00.0\n",
        stderr: "",
      });

      const usages = await probe.probe([]);

      expect(usages).toEqual([{ key: "01:00.0", usage: 42, temperature: 55, vramUsed: 2 }]);
    });

    it("returns [] when nvidia-smi produces no output", async () => {
      mockSafeExec.mockResolvedValue({ stdout: "", stderr: "boom" });
      expect(await probe.probe([])).toEqual([]);
    });
  });
});
