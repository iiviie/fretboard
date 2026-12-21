import sys, torch, train
from video_tabs.notes import DATA
for n in sys.argv[1:]:
    z = torch.load(DATA / f"models/{n}.pt", map_location="cpu"); m = train.Ear(*z["cfg"]); m.load_state_dict(z["net"]); m.eval(); train.D = "cpu"; train.export(m, DATA / f"models/{n}.onnx")
