
- Added application use case `generateBimProcurementTakeoff`: orchestrates the pure takeoff engine and persists each generated draft requirement through `ConstructionMarketRepository`, reporting persistence failures separately while retaining source evidence. It does not approve or procure automatically.
