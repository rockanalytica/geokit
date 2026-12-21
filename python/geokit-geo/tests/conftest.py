"""What every test runs with: PROJ never fetches anything by itself, and it
sees no grid that another program installed for the user, so a test sees
only the grids it put in place itself. Set before pyproj loads PROJ."""

import os
import tempfile

os.environ["PROJ_USER_WRITABLE_DIRECTORY"] = tempfile.mkdtemp(prefix="geokit-proj-")
os.environ["PROJ_NETWORK"] = "OFF"
